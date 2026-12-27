import Decimal from "decimal.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseInputDate } from "@/lib/dates";
import { customerAccounts, statementFor } from "@/lib/services/accounts";
import { recordExpense } from "@/lib/services/banking";
import { clearAll } from "@/lib/services/clear";
import { cancelDeliveryNote, confirmDeliveryNote, createDeliveryNote, deliveryNoteToInvoice } from "@/lib/services/delivery-notes";
import { CODES, generalLedger, incomeStatement, totals, trialBalance } from "@/lib/services/gl";
import { addOpeningStock, createInvoice, postInvoice } from "@/lib/services/inventory";
import { setClosedThrough } from "@/lib/services/lock";
import { recordCustomerPayment } from "@/lib/services/payments";
import { addQuoteLine, confirmQuote, createQuote } from "@/lib/services/quotes";
import { stockMovements } from "@/lib/services/reports";

/**
 * Sales cut-off on delivery notes, customer advances, expenses kept on their account, statements and
 * stock movement for a period. Dated 2017, and the database is emptied afterwards, so these books
 * never mix with the other test files'.
 */

const d = (s: string) => parseInputDate(s)!;
const n = (v: { toString(): string }) => Number(v.toString());
const pay = { method: "BANK_TRANSFER" as const, reference: null, notes: null };
let bank: number, customer: number, item: number, lateNote: number;

const balance = (sums: Map<string, { debit: Decimal; credit: Decimal }>, code: string) => {
  const t = sums.get(code);
  return t ? n(t.debit.minus(t.credit)) : 0;
};

let serial = 0;
async function deliver(date: string, qty: string) {
  const q = await createQuote(customer, d("2017-12-01"), d("2099-12-31"));
  await addQuoteLine(q.id, { itemId: item, qty, unitPrice: "100" });
  await confirmQuote(q.id);
  const n = await createDeliveryNote(q.id, { date: d(date) });
  await confirmDeliveryNote(n.id, `CUT-${++serial}`);
  return db.deliveryNote.findUniqueOrThrow({ where: { id: n.id } });
}

beforeAll(async () => {
  await setClosedThrough(null);
  bank = (await db.moneyAccount.create({ data: { name: "CO Bank", openingBalance: 0, openingDate: d("2017-01-01") } })).id;
  customer = (await db.customer.create({ data: { name: "CO Customer" } })).id;
  item = (await db.item.create({ data: { code: "CO-ITEM", name: "Cutoff Citral" } })).id;
  // 100 kg at 50 each: 5,000 in stock.
  await addOpeningStock({ itemId: item, qty: 100, unitCostEgp: 50, date: d("2017-01-01"), expiryDate: null, supplierBatchNo: null });
});

afterAll(async () => {
  await setClosedThrough(null);
  await clearAll();
});

describe("sales cut-off on delivery notes", () => {
  it("counts goods delivered on 28 December as sold in December, though invoiced in January", async () => {
    // 10 kg at 100 went out on 28 December 2017, at an average cost of 50.
    const note = await deliver("2017-12-28", "10");
    const [line] = await db.deliveryNoteLine.findMany({ where: { noteId: note.id } });
    expect(n(line.unitCost!)).toBe(50);

    let gl = await generalLedger();
    const dec2017 = totals(gl, { from: d("2017-01-01"), to: d("2017-12-31") });
    expect(balance(dec2017, CODES.delivered)).toBe(1000);
    expect(balance(dec2017, CODES.sales)).toBe(-1000);
    expect(balance(dec2017, CODES.cogs)).toBe(500);
    expect(balance(dec2017, CODES.stock)).toBe(4500);

    // Invoiced on 3 January 2018.
    const inv = await deliveryNoteToInvoice(note.id);
    await db.invoice.update({ where: { id: inv.id }, data: { date: d("2018-01-03") } });
    await postInvoice(inv.id);

    gl = await generalLedger();
    // 2017 still shows the sale; 2018 doesn't count it again.
    expect(incomeStatement(gl, d("2017-01-01"), d("2017-12-31")).revenue.total.toNumber()).toBe(1000);
    expect(incomeStatement(gl, d("2017-01-01"), d("2017-12-31")).costOfSales.total.toNumber()).toBe(500);
    expect(incomeStatement(gl, d("2018-01-01"), d("2018-01-31")).revenue.total.toNumber()).toBe(0);
    expect(incomeStatement(gl, d("2018-01-01"), d("2018-01-31")).costOfSales.total.toNumber()).toBe(0);
    const jan = totals(gl, { to: d("2018-01-31") });
    expect(balance(jan, CODES.delivered)).toBe(0);
    expect(balance(jan, CODES.customers)).toBe(1140);
    expect(balance(jan, CODES.vatOut)).toBe(-140);
    expect(balance(jan, CODES.stock)).toBe(4500);
    const tb = trialBalance(gl, d("2018-01-31"));
    expect(n(tb.debit)).toBe(n(tb.credit));
  });

  it("leaves no extra entry when the invoice is dated the day the goods went out", async () => {
    const note = await deliver("2018-01-05", "5");
    const inv = await deliveryNoteToInvoice(note.id);
    await db.invoice.update({ where: { id: inv.id }, data: { date: d("2018-01-05") } });
    await postInvoice(inv.id);
    const gl = await generalLedger();
    expect(gl.entries.filter((e) => e.ref === note.number)).toHaveLength(0);
  });

  it("can't change a delivery note once its date is closed", async () => {
    lateNote = (await deliver("2017-12-29", "2")).id;
    await setClosedThrough(d("2017-12-31"));
    await expect(cancelDeliveryNote(lateNote)).rejects.toThrow(/books are closed/);
    await setClosedThrough(null);
    await cancelDeliveryNote(lateNote);
    const gl = await generalLedger();
    expect(balance(totals(gl, { to: d("2017-12-31") }), CODES.delivered)).toBe(1000);
  });
});

describe("customer advances", () => {
  it("keeps money paid beyond what is owed as a liability, and uses it on the next invoice", async () => {
    // Owed 1,140 + 570; pays 2,000: 290 is held for the customer.
    await recordCustomerPayment(customer, { ...pay, date: d("2018-01-10"), amount: "2000", invoiceId: null, accountId: bank });
    let gl = await generalLedger();
    let s = totals(gl, { to: d("2018-01-10") });
    expect(balance(s, CODES.customers)).toBe(0);
    expect(balance(s, CODES.customerAdvances)).toBe(-290);

    // A 3 kg invoice (342) uses the 290; 52 is owed.
    const inv = await createInvoice(customer, d("2018-02-01"));
    await db.invoiceLine.create({ data: { invoiceId: inv.id, itemId: item, qty: 3, unitPrice: 100 } });
    await postInvoice(inv.id);
    gl = await generalLedger();
    s = totals(gl, { to: d("2018-02-28") });
    expect(balance(s, CODES.customers)).toBe(52);
    expect(balance(s, CODES.customerAdvances)).toBe(0);
  });
});

describe("statements for a period", () => {
  it("starts from the balance brought forward and ends with the balance at the period's end", async () => {
    const [acc] = await customerAccounts({ id: customer });
    const cut = statementFor(acc.statement, { from: d("2018-01-06"), to: d("2018-01-31") }, (l) => ({ in: l.charge, out: l.payment }));
    expect(n(cut.opening)).toBe(1710);
    expect(cut.rows).toHaveLength(1);
    expect(n(cut.out)).toBe(2000);
    expect(n(cut.closing)).toBe(-290);
  });
});

describe("expenses keep their account", () => {
  it("stays on the account after the account is renamed", async () => {
    const rent = await db.ledgerAccount.findUniqueOrThrow({ where: { code: "6203" } });
    const e = await recordExpense({ date: d("2018-03-01"), category: "rent", description: null, payee: null, amount: "3000", vat: "0", accountId: bank, reference: null });
    expect(e.ledgerAccountId).toBe(rent.id);
    await db.ledgerAccount.update({ where: { id: rent.id }, data: { name: "Office rent" } });
    try {
      const gl = await generalLedger();
      expect(balance(totals(gl, { from: d("2018-03-01"), to: d("2018-03-01") }), "6203")).toBe(3000);
    } finally {
      await db.ledgerAccount.update({ where: { id: rent.id }, data: { name: rent.name } });
    }
  });
});

describe("stock movement", () => {
  it("shows the start, what came in and went out, and the end, in quantity and cost", async () => {
    const { rows } = await stockMovements(d("2018-01-01"), d("2018-12-31"));
    const r = rows.find((x) => x.itemId === item)!;
    expect(n(r.opening.qty)).toBe(100);
    expect(n(r.opening.value)).toBe(5000);
    expect(n(r.sold.qty)).toBe(18);
    expect(n(r.sold.value)).toBe(900);
    expect(n(r.closing.qty)).toBe(82);
    expect(n(r.closing.value)).toBe(4100);
  });
});
