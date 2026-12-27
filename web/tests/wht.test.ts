import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseInputDate } from "@/lib/dates";
import { invoiceTotals } from "@/lib/costing";
import { customerAccounts } from "@/lib/services/accounts";
import { addCreditLine, createCreditNote, postCreditNote } from "@/lib/services/credits";
import { generalLedger, totals } from "@/lib/services/gl";
import { addOpeningStock, createInvoice, postInvoice } from "@/lib/services/inventory";
import { recordCustomerPayment } from "@/lib/services/payments";
import { withholdingReport } from "@/lib/services/reports";

// 2020 dates keep these books apart from the other test files, which share the database.
const d = (s: string) => parseInputDate(s)!;
const n = (v: { toString(): string }) => Number(v.toString());
let customer: number, invoiceId: number;

beforeAll(async () => {
  customer = (await db.customer.create({ data: { name: "WHT Customer", taxId: "300111222" } })).id;
  const item = (await db.item.create({ data: { code: "WHT-ITEM", name: "Hedione" } })).id;
  await addOpeningStock({ itemId: item, qty: 100, unitCostEgp: 500, date: d("2020-01-01"), expiryDate: null, supplierBatchNo: null });
  const inv = await createInvoice(customer, d("2020-02-01"), { whtRate: 1 });
  await db.invoiceLine.create({ data: { invoiceId: inv.id, itemId: item, qty: 100, unitPrice: 1000 } });
  await postInvoice(inv.id);
  invoiceId = inv.id;
});

describe("withholding tax (WHT)", () => {
  it("is 1% of the amount before VAT, taken off what the customer owes", () => {
    const t = invoiceTotals([{ qty: 100, unitPrice: 1000 }], 14, 1);
    expect([t.net, t.vat, t.total, t.wht, t.due].map(n)).toEqual([100000, 14000, 114000, 1000, 113000]);
    expect(n(invoiceTotals([{ qty: 1, unitPrice: 100 }], 14).due)).toBe(114);
  });

  it("books the tax when the invoice is posted: the customer owes 99% and 1430 holds the 1%", async () => {
    const [acc] = await customerAccounts({ id: customer });
    expect(n(acc.balance)).toBe(113000);
    const t = totals(await generalLedger(), { from: d("2020-02-01"), to: d("2020-02-01") });
    expect(n(t.get("1430")!.debit)).toBe(1000);
    expect((await db.invoice.findUniqueOrThrow({ where: { id: invoiceId } })).whtAtPosting).toBe(true);
  });

  it("won't take the tax again on the payment, and the money received settles the invoice", async () => {
    const pay = (wht?: string) => recordCustomerPayment(customer, { invoiceId, accountId: null, date: d("2020-03-01"), amount: "113000", wht, method: "BANK_TRANSFER", reference: null, notes: null });
    await expect(pay("1000")).rejects.toThrow("already booked when it was posted");
    await pay();
    const [paid] = await customerAccounts({ id: customer });
    expect(n(paid.balance)).toBe(0);
    const t = totals(await generalLedger(), { to: d("2020-12-31") });
    expect(n(t.get("1430")!.debit.minus(t.get("1430")!.credit))).toBe(1000);
  });

  it("credits 99% on a credit note, and takes its 1% back out of 1430 and the report", async () => {
    const line = await db.invoiceLine.findFirstOrThrow({ where: { invoiceId } });
    const cn = await createCreditNote(invoiceId, d("2020-03-10"), "Returned");
    expect(n(cn.whtRate)).toBe(1);
    await addCreditLine(cn.id, { invoiceLineId: line.id, qty: 10, restock: true });
    await postCreditNote(cn.id);
    const [acc] = await customerAccounts({ id: customer });
    expect(n(acc.balance)).toBe(-11300);
    const { rows, total } = await withholdingReport(d("2020-01-01"), d("2020-03-31"));
    expect(rows.map((r) => [r.name, n(r.net), n(r.wht)])).toEqual([["WHT Customer", 90000, 900]]);
    expect(n(total.wht)).toBe(900);
  });

  it("keeps invoices posted the other way as they were: full total billed, the payment records the tax", async () => {
    const item = await db.item.findFirstOrThrow({ where: { code: "WHT-ITEM" } });
    const inv = await createInvoice(customer, d("2020-04-01"), { whtRate: 1 });
    await db.invoiceLine.create({ data: { invoiceId: inv.id, itemId: item.id, qty: 10, unitPrice: 1000 } });
    await postInvoice(inv.id);
    await db.invoice.update({ where: { id: inv.id }, data: { whtAtPosting: false } });
    const [acc] = await customerAccounts({ id: customer });
    expect(n(acc.balance)).toBe(-11300 + 11400);
    await recordCustomerPayment(customer, { invoiceId: inv.id, accountId: null, date: d("2020-04-10"), amount: "11300", wht: "100", method: "BANK_TRANSFER", reference: null, notes: null });
    const [paid] = await customerAccounts({ id: customer });
    expect(n(paid.balance)).toBe(-11300);
    const t = totals(await generalLedger(), { from: d("2020-04-01"), to: d("2020-04-30") });
    expect(n(t.get("1430")!.debit)).toBe(100);
    const { total } = await withholdingReport(d("2020-04-01"), d("2020-04-30"));
    expect(n(total.wht)).toBe(100);
  });

  it("doesn't mark invoices without withholding tax", async () => {
    const item = await db.item.findFirstOrThrow({ where: { code: "WHT-ITEM" } });
    await addOpeningStock({ itemId: item.id, qty: 1, unitCostEgp: 500, date: d("2020-05-01"), expiryDate: null, supplierBatchNo: null });
    const inv = await createInvoice(customer, d("2020-05-01"));
    await db.invoiceLine.create({ data: { invoiceId: inv.id, itemId: item.id, qty: 1, unitPrice: 1000 } });
    await postInvoice(inv.id);
    expect((await db.invoice.findUniqueOrThrow({ where: { id: inv.id } })).whtAtPosting).toBe(false);
  });

  it("moves invoices posted the old way onto the new booking, unless a payment already recorded their tax", async () => {
    const other = (await db.customer.create({ data: { name: "WHT Old Customer" } })).id;
    const item = await db.item.findFirstOrThrow({ where: { code: "WHT-ITEM" } });
    await addOpeningStock({ itemId: item.id, qty: 20, unitCostEgp: 500, date: d("2020-06-01"), expiryDate: null, supplierBatchNo: null });
    const old = async (date: string, qty: number) => {
      const inv = await createInvoice(other, d(date), { whtRate: 1 });
      await db.invoiceLine.create({ data: { invoiceId: inv.id, itemId: item.id, qty, unitPrice: 2500 } });
      await postInvoice(inv.id);
      await db.invoice.update({ where: { id: inv.id }, data: { whtAtPosting: false } });
      return inv.id;
    };
    // 13 x 2,500 = 32,500 + VAT 4,550 = 37,050; 1% is 325, so 36,725 is due.
    const open = await old("2020-06-02", 13);
    const taxPaid = await old("2020-06-03", 1);
    await recordCustomerPayment(other, { invoiceId: taxPaid, accountId: null, date: d("2020-06-10"), amount: "2825", wht: "25", method: "BANK_TRANSFER", reference: null, notes: null });
    expect(n((await customerAccounts({ id: other }))[0].balance)).toBe(37050);

    // The migration's own SQL, kept to this test's customer so the other test files' books are untouched.
    const sql = readFileSync("prisma/migrations/20261227100000_wht_at_posting_old_invoices/migration.sql", "utf8").replace(/;\s*$/, ` AND "customerId" = ${other};`);
    await db.$executeRawUnsafe(sql.replace(/^--.*$/gm, ""));

    const flags = await db.invoice.findMany({ where: { id: { in: [open, taxPaid] } }, select: { id: true, whtAtPosting: true } });
    expect(Object.fromEntries(flags.map((f) => [f.id, f.whtAtPosting]))).toEqual({ [open]: true, [taxPaid]: false });
    expect(n((await customerAccounts({ id: other }))[0].balance)).toBe(36725);
    const t = totals(await generalLedger(), { from: d("2020-06-02"), to: d("2020-06-02") });
    expect(n(t.get("1430")!.debit)).toBe(325);
  });
});
