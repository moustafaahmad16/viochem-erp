import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseInputDate } from "@/lib/dates";
import { recordExpense } from "@/lib/services/banking";
import { clearAll } from "@/lib/services/clear";
import { CODES } from "@/lib/services/gl";
import { addOpeningStock, createInvoice, postInvoice } from "@/lib/services/inventory";
import { closedThrough, setClosedThrough } from "@/lib/services/lock";
import { closeYear, yearEndReview } from "@/lib/services/year-end";

/**
 * The year-end page's checklist and closing entry, on a small 2016. The database is emptied
 * afterwards, so these books never mix with the other test files'.
 */

const d = (s: string) => parseInputDate(s)!;
const n = (v: { toString(): string }) => Number(v.toString());
let bank: number, draft: number;

beforeAll(async () => {
  bank = (await db.moneyAccount.create({ data: { name: "YP Bank", openingBalance: 100_000, openingDate: d("2016-01-01") } })).id;
  const customer = (await db.customer.create({ data: { name: "YP Customer" } })).id;
  const item = (await db.item.create({ data: { code: "YP-ITEM", name: "Citral" } })).id;
  await addOpeningStock({ itemId: item, qty: 100, unitCostEgp: 50, date: d("2016-01-01"), expiryDate: null, supplierBatchNo: null });
  // Sold 10 at 100: 1,000 of sales, 500 of cost.
  const inv = await createInvoice(customer, d("2016-06-01"));
  await db.invoiceLine.create({ data: { invoiceId: inv.id, itemId: item, qty: 10, unitPrice: 100 } });
  await postInvoice(inv.id);
  // Rent 200: profit 300.
  await recordExpense({ date: d("2016-07-01"), category: "Rent", description: null, payee: null, amount: "200", vat: "0", accountId: bank, reference: null });
  // Left in draft in December.
  draft = (await createInvoice(customer, d("2016-12-28"))).id;
  await db.invoiceLine.create({ data: { invoiceId: draft, itemId: item, qty: 1, unitPrice: 100 } });
});

afterAll(async () => {
  await setClosedThrough(null);
  await clearAll();
});

describe("closing the year page", () => {
  it("lists what is still open in the year, before it ends", async () => {
    const r = await yearEndReview(2016, d("2016-12-20"));
    expect(r.ended).toBe(false);
    const drafts = r.checks.find((c) => c.key === "draftInvoices")!;
    expect(drafts.count).toBe(1);
    expect(drafts.docs[0].href).toBe(`/invoices/${draft}`);
    expect(n(r.figures.netProfit)).toBe(300);
    expect(r.figures.balanced).toBe(true);
    expect(r.money.map((m) => [m.id, n(m.balance)])).toEqual([[bank, 99800]]);
  });

  it("shows the closing entry: income and expenses to retained earnings", async () => {
    const r = await yearEndReview(2016, d("2016-12-20"));
    const last = r.closing.lines.at(-1)!;
    expect(last.code).toBe(CODES.retained);
    expect(n(last.credit)).toBe(300);
    expect(r.closing.lines.find((l) => l.code === CODES.sales)!.debit.toNumber()).toBe(1000);
  });

  it("won't lock a year that hasn't ended", async () => {
    await expect(closeYear(2016, d("2016-12-20"))).rejects.toThrow(/hasn't ended/);
    expect(await closedThrough()).toBeNull();
  });

  it("opens this year, or last year from January to March until it is locked", async () => {
    expect((await yearEndReview(null, d("2016-12-20"))).year).toBe(2016);
    // A year the books have nothing in, like the year before they start, is never shown.
    expect((await yearEndReview(2015, d("2016-12-20"))).year).toBe(2016);
    expect((await yearEndReview(null, d("2016-12-20"))).years).toEqual([2016]);
    expect((await yearEndReview(null, d("2017-01-05"))).year).toBe(2016);
    expect((await yearEndReview(2017, d("2017-01-05"))).year).toBe(2017);
    // Later in the year, this year again, even if last year was never locked.
    expect((await yearEndReview(null, d("2017-05-01"))).year).toBe(2017);
  });

  it("after the year: closing booked, next year at zero, then locked", async () => {
    const before = await yearEndReview(2016, d("2017-01-05"));
    expect(before.closing.booked).toBe(true);
    expect(before.after!.incomeLeft).toBe(0);
    expect(n(before.after!.earlierProfit)).toBe(0);
    expect(before.locked).toBe(false);
    await closeYear(2016, d("2017-01-05"));
    expect(await closedThrough()).toEqual(d("2016-12-31"));
    expect((await yearEndReview(2016, d("2017-01-05"))).locked).toBe(true);
    // Once last year is locked, the page opens on this year.
    expect((await yearEndReview(null, d("2017-01-05"))).year).toBe(2017);
    // Locking again, or an earlier year, never moves the lock back.
    await closeYear(2015, d("2017-01-05"));
    expect(await closedThrough()).toEqual(d("2016-12-31"));
  });
});
