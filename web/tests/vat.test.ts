import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseInputDate } from "@/lib/dates";
import { recordExpense } from "@/lib/services/banking";
import { addCreditLine, createCreditNote, postCreditNote } from "@/lib/services/credits";
import { generalLedger } from "@/lib/services/gl";
import { addOpeningStock, createInvoice, createShipment, postInvoice, receiveShipment } from "@/lib/services/inventory";
import { createJournal } from "@/lib/services/journal";
import { buildReport } from "@/lib/reports/definitions";
import { translator } from "@/i18n/core";
import { firstVatDate, vatReturn } from "@/lib/services/vat";

// 2019 dates keep these books apart from the other test files, which share the database.
const d = (s: string) => parseInputDate(s)!;
const n = (v: { toString(): string } | null) => (v == null ? null : Number(v.toString()));
const MARCH = { from: d("2019-03-01"), to: d("2019-03-31") };
const APRIL = { from: d("2019-04-01"), to: d("2019-04-30") };

beforeAll(async () => {
  const bank = (await db.moneyAccount.create({ data: { name: "VAT bank", openingBalance: 500000, openingDate: d("2019-01-01") } })).id;
  const customer = (await db.customer.create({ data: { name: "VAT Customer" } })).id;
  const supplier = (await db.supplier.create({ data: { name: "VAT Supplier", currency: "EGP" } })).id;
  const item = (await db.item.create({ data: { code: "VAT-ITEM", name: "Linalool" } })).id;
  await addOpeningStock({ itemId: item, qty: 100, unitCostEgp: 100, date: d("2019-01-01"), expiryDate: null, supplierBatchNo: null });

  // March: sell 10,000 + 1,400 VAT, take back 1,000 + 140, pay 2,800 import VAT and an expense with 70 VAT.
  const inv = await createInvoice(customer, d("2019-03-05"));
  await db.invoiceLine.create({ data: { invoiceId: inv.id, itemId: item, qty: 50, unitPrice: 200 } });
  await postInvoice(inv.id);
  const cn = await createCreditNote(inv.id, d("2019-03-20"), "Returned");
  await addCreditLine(cn.id, { invoiceLineId: (await db.invoiceLine.findFirstOrThrow({ where: { invoiceId: inv.id } })).id, qty: 5, restock: true });
  await postCreditNote(cn.id);
  const sh = await createShipment({ supplierId: supplier, currency: "EGP", fxRate: "1", orderDate: d("2019-03-01"), etd: null, eta: null, supplierInvoiceNo: null, allocation: "VALUE", notes: null, paymentTerms: "ADVANCE", dueDate: null });
  await db.shipmentLine.create({ data: { shipmentId: sh.id, itemId: item, qty: 100, unitPrice: 200 } });
  await db.shipmentCharge.create({ data: { shipmentId: sh.id, kind: "Import VAT", amountEgp: 2800, amount: 2800, date: d("2019-03-10"), accountId: bank } });
  await db.shipmentCharge.create({ data: { shipmentId: sh.id, kind: "Customs duty", amountEgp: 1000, amount: 1000, date: d("2019-03-10"), accountId: bank } });
  await receiveShipment(sh.id, d("2019-03-12"));
  await recordExpense({ date: d("2019-03-25"), category: "Rent", description: null, payee: "Landlord", amount: "500", vat: "70", accountId: bank, reference: null });

  // April: sell 20,000 + 2,800 VAT, then pay March's credit-adjusted VAT over to the tax authority.
  const april = await createInvoice(customer, d("2019-04-02"));
  await db.invoiceLine.create({ data: { invoiceId: april.id, itemId: item, qty: 40, unitPrice: 500 } });
  await postInvoice(april.id);
  const code = async (c: string) => `L${(await db.ledgerAccount.findUniqueOrThrow({ where: { code: c } })).id}`;
  await createJournal({
    date: d("2019-04-15"),
    memo: "VAT paid to the tax authority",
    createdBy: null,
    lines: [
      { account: await code("2210"), debit: "1290", credit: "", memo: null },
      { account: `M${bank}`, debit: "", credit: "1290", memo: null },
    ],
  });
});

describe("monthly VAT", () => {
  it("takes VAT on sales less credit notes, and VAT paid on imports and expenses, from the books", async () => {
    const r = vatReturn(await generalLedger(), MARCH.from, MARCH.to);
    expect(r.sales.map((s) => [s.kind, n(s.base), n(s.vat)])).toEqual([
      ["invoice", 10000, 1400],
      ["credit", -1000, -140],
    ]);
    // Customs duty is product cost, not VAT, so it isn't listed.
    expect(r.purchases.map((p) => [p.kind, n(p.base), n(p.vat)])).toEqual([
      ["import", null, 2800],
      ["expense", 500, 70],
    ]);
    expect([n(r.salesBase), n(r.outputVat), n(r.inputVat), n(r.net)]).toEqual([9000, 1260, 2870, -1610]);
    // More VAT paid than charged: a credit, carried into April.
    expect([n(r.opening), n(r.closing)]).toEqual([0, -1610]);
  });

  it("carries a credit forward, and shows paying the VAT over as settling the balance", async () => {
    const r = vatReturn(await generalLedger(), APRIL.from, APRIL.to);
    expect([n(r.outputVat), n(r.inputVat), n(r.net)]).toEqual([2800, 0, 2800]);
    expect(r.other.map((o) => [o.kind, o.memo, n(o.vat)])).toEqual([["other", "VAT paid to the tax authority", -1290]]);
    expect([n(r.opening), n(r.closing)]).toEqual([-1610, -1610 + 2800 - 1290]);
  });

  it("lists months from the first VAT, and downloads the same numbers", async () => {
    const gl = await generalLedger();
    expect(firstVatDate(gl)!.getTime()).toBeLessThanOrEqual(d("2019-03-05").getTime());
    const report = await buildReport("vat", new URLSearchParams({ month: "2019-03" }), translator("en"));
    expect(report!.file).toBe("vat-2019-03");
    const [summary, sales, purchases] = report!.sections;
    expect(summary.rows.map((r) => [r[0], n(r[1] as never), r[2]])).toEqual([
      ["VAT on sales", 1260, ""],
      ["VAT paid on purchases", 2870, ""],
      ["This month's VAT", 1610, "In credit"],
      ["From earlier months", 0, "To pay"],
      ["At the end of the month", 1610, "In credit"],
    ]);
    expect(sales.rows).toHaveLength(2);
    expect(n(purchases.total![5] as never)).toBe(2870);
  });
});
