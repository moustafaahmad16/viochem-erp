import Decimal from "decimal.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseInputDate } from "@/lib/dates";
import { customerAccounts, supplierAccounts } from "@/lib/services/accounts";
import { addAsset, depreciationSchedule, disposeAsset } from "@/lib/services/assets";
import { accountLedgers, deleteExpense, recordExpense } from "@/lib/services/banking";
import { clearAll } from "@/lib/services/clear";
import { accountStatement, balanceSheet, CODES, generalLedger, incomeStatement, moneyCode, totals, trialBalance, type GlEntry } from "@/lib/services/gl";
import { cancelInvoice, createInvoice, createShipment, postInvoice, receiveShipment } from "@/lib/services/inventory";
import { setClosedThrough } from "@/lib/services/lock";
import { deleteCustomerPayment, recordCustomerPayment, recordSupplierPayment } from "@/lib/services/payments";
import { addCharge } from "@/lib/services/shipment-costs";

/**
 * A whole year of a small importer's books, 2018, worked out by hand, then closed into 2019.
 * Every figure below is checked against the ledger. The database is emptied afterwards, so these
 * books never mix with the other test files' (which use 2020 onwards).
 */

const d = (s: string) => parseInputDate(s)!;
const n = (v: { toString(): string }) => Number(v.toString());
const pay = { method: "BANK_TRANSFER" as const, reference: null, notes: null };
const YEAR_START = d("2018-01-01");
const YEAR_END = d("2018-12-31");
let egp: number, usd: number, customer: number, supplier: number, local: number, item: number, firstInvoice: number, firstPayment: number;

const balance = (sums: Map<string, { debit: Decimal; credit: Decimal }>, code: string) => {
  const t = sums.get(code);
  return t ? n(t.debit.minus(t.credit)) : 0;
};
const entryOf = (entries: GlEntry[], memo: RegExp) => entries.find((e) => memo.test(e.memo));
const lines = (e: GlEntry | undefined) => (e ? e.lines.map((l) => [l.code, n(l.debit.minus(l.credit))]) : []);

beforeAll(async () => {
  egp = (await db.moneyAccount.create({ data: { name: "YE Bank", openingBalance: 1_000_000, openingDate: YEAR_START } })).id;
  // 12,000 dollars carried at 17.5: EGP 210,000.
  usd = (await db.moneyAccount.create({ data: { name: "YE Dollars", currency: "USD", openingBalance: 12_000, openingFxRate: 17.5, openingDate: YEAR_START } })).id;
  customer = (await db.customer.create({ data: { name: "YE Customer", taxId: "100200300" } })).id;
  supplier = (await db.supplier.create({ data: { name: "YE Supplier", currency: "USD" } })).id;
  // A local supplier owed EGP 50,000 from before.
  local = (await db.supplier.create({ data: { name: "YE Local", currency: "EGP", openingBalance: 50_000, openingBalanceDate: YEAR_START } })).id;
  item = (await db.item.create({ data: { code: "YE-ITEM", name: "Linalool" } })).id;

  // Ordered on 10 January; the supplier's invoice is dated 1 February. 1,000 kg at USD 10, at 18.
  const sh = await createShipment({ supplierId: supplier, currency: "USD", fxRate: "18", orderDate: d("2018-01-10"), etd: null, eta: null, supplierInvoiceNo: "SI-1", allocation: "VALUE", notes: null });
  await db.shipment.update({ where: { id: sh.id }, data: { invoiceDate: d("2018-02-01") } });
  await db.shipmentLine.create({ data: { shipmentId: sh.id, itemId: item, qty: 1000, unitPrice: 10 } });
  await addCharge(sh.id, { kind: "Freight", description: null, currency: "EGP", amount: "20000", fxRate: null, estimated: false, date: d("2018-02-15"), accountId: egp });
  // VAT paid at customs: reclaimed, so not part of the goods' cost.
  await addCharge(sh.id, { kind: "Import VAT", description: null, currency: "EGP", amount: "28000", fxRate: null, estimated: false, date: d("2018-02-20"), accountId: egp });
  await receiveShipment(sh.id, d("2018-02-25"));
  // USD 10,000 owed at 18 (EGP 180,000), paid from dollars carried at 17.5 (EGP 175,000): a gain of 5,000.
  await recordSupplierPayment(supplier, { ...pay, date: d("2018-03-01"), amount: "10000", currency: "USD", fxRate: "18", shipmentId: sh.id, accountId: usd });

  // 400 kg at 400: 160,000 + VAT 22,400 = 182,400 billed. The customer keeps back 1% (1,600) and pays 180,800.
  const inv = await createInvoice(customer, d("2018-04-01"), { whtRate: 1 });
  await db.invoiceLine.create({ data: { invoiceId: inv.id, itemId: item, qty: 400, unitPrice: 400 } });
  await postInvoice(inv.id);
  firstInvoice = inv.id;
  firstPayment = (await recordCustomerPayment(customer, { ...pay, date: d("2018-04-20"), amount: "180800", wht: "1600", invoiceId: inv.id, accountId: egp })).id;
  // 100 kg at 400: 45,600 billed, 45,595 paid, 5 written off.
  const inv2 = await createInvoice(customer, d("2018-05-01"));
  await db.invoiceLine.create({ data: { invoiceId: inv2.id, itemId: item, qty: 100, unitPrice: 400 } });
  await postInvoice(inv2.id);
  await recordCustomerPayment(customer, { ...pay, notes: "Bank charge taken by the customer", date: d("2018-05-10"), amount: "45595", writeOff: "5", invoiceId: inv2.id, accountId: egp });

  // Transport 10,000 + VAT 1,400, 1% (100) kept back for the tax authority: 11,300 paid.
  await recordExpense({ date: d("2018-06-01"), category: "Transport to customers", description: null, payee: "Carrier", amount: "10000", vat: "1400", wht: "100", accountId: egp, reference: null });
  // The local supplier's 50,000: 49,500 paid and 500 kept back.
  await recordSupplierPayment(local, { ...pay, date: d("2018-06-15"), amount: "49500", wht: "500", currency: "EGP", fxRate: "1", shipmentId: null, accountId: egp });

  // A van: 180,000 over 18 months, 10,000 a month from July. Six months in 2018.
  await addAsset({ name: "YE Van", category: "Vehicles", acquiredOn: d("2018-07-15"), cost: "180000", vat: "0", accountId: egp, lifeMonths: 18, salvage: "0", notes: null });

  // The 2,000 dollars left (carried at 35,000) are worth 38,000 at the year-end rate of 19.
  await db.fxRevaluation.create({ data: { date: YEAR_END, currency: "USD", rate: 19 } });

  // In 2019: a computer bought for 24,000 over 24 months, sold in April for 20,000.
  const pc = await addAsset({ name: "YE Computer", category: "Computers", acquiredOn: d("2019-01-10"), cost: "24000", vat: "0", accountId: egp, lifeMonths: 24, salvage: "0", notes: null });
  await disposeAsset(pc.id, { date: d("2019-04-15"), proceeds: "20000", accountId: egp });
});

afterAll(async () => {
  await setClosedThrough(null);
  await clearAll();
});

describe("a year of books, by hand", () => {
  it("owes an import from the supplier's invoice date, and keeps import VAT out of the goods' cost", async () => {
    const gl = await generalLedger();
    const goods = gl.entries.find((e) => /Goods from YE Supplier/.test(e.memo))!;
    expect(goods.date).toEqual(d("2018-02-01"));
    expect(lines(goods)).toEqual([[CODES.transit, 180000], [CODES.suppliers, -180000]]);
    expect(lines(entryOf(gl.entries, /^Import VAT/))).toEqual([[CODES.vatIn, 28000], [moneyCode({ id: egp, kind: "BANK" }), -28000]]);
    const lot = await db.lot.findFirstOrThrow({ where: { itemId: item } });
    expect(n(lot.unitCostEgp)).toBe(200);
    const [acc] = (await supplierAccounts({ id: supplier }))[0].accounts;
    expect(acc.statement[0].date).toEqual(d("2018-02-01"));
  });

  it("books withholding tax and write-offs when the customer pays", async () => {
    const gl = await generalLedger();
    const sale = gl.entries.find((e) => e.href === `/invoices/${firstInvoice}`)!;
    expect(lines(sale)).toEqual([[CODES.customers, 182400], [CODES.sales, -160000], [CODES.vatOut, -22400], [CODES.cogs, 80000], [CODES.stock, -80000]]);
    const paid = gl.entries.find((e) => e.ref.startsWith("RCV") && e.date.getTime() === d("2018-04-20").getTime())!;
    expect(lines(paid)).toEqual([[moneyCode({ id: egp, kind: "BANK" }), 180800], [CODES.whtByCustomers, 1600], [CODES.customers, -182400]]);
    const [acc] = await customerAccounts({ id: customer });
    expect(n(acc.balance)).toBe(0);
  });

  it("keeps back withholding tax from local suppliers and expenses", async () => {
    const sums = totals(await generalLedger(), { to: YEAR_END });
    expect(balance(sums, CODES.whtPayable)).toBe(-600);
    const [acc] = (await supplierAccounts({ id: local }))[0].accounts;
    expect(n(acc.balance)).toBe(0);
  });

  it("depreciates the van monthly and values the dollars at the year-end rate", async () => {
    const gl = await generalLedger();
    const sums = totals(gl, { to: YEAR_END });
    expect(balance(sums, CODES.fixedAssets)).toBe(180000 + 0); // the computer was bought and sold in 2019
    expect(balance(sums, CODES.depreciationToDate)).toBe(-60000);
    expect(balance(sums, moneyCode({ id: usd, kind: "BANK" }))).toBe(38000);
    expect(lines(entryOf(gl.entries, /^USD valued at 19/))).toEqual([[moneyCode({ id: usd, kind: "BANK" }), 3000], [CODES.fx, -3000]]);
  });

  it("matches the bank's own statement", async () => {
    const gl = await generalLedger();
    const [bank] = await accountLedgers({ id: egp });
    const account = gl.accounts.find((a) => a.moneyAccountId === egp)!;
    // 1,000,000 - 20,000 - 28,000 + 180,800 + 45,595 - 11,300 - 49,500 - 180,000 - 24,000 + 20,000
    expect(n(accountStatement(gl, account, YEAR_START, d("2019-12-31")).closing)).toBe(933595);
    expect(n(bank.balance)).toBe(933595);
  });

  it("gives the year's profit: 200,000 of sales less costs, plus 8,000 of exchange gains", async () => {
    const p = incomeStatement(await generalLedger(), YEAR_START, YEAR_END);
    // Sales 200,000; cost 100,000; transport 10,000; written off 5; depreciation 60,000; exchange gain 8,000.
    expect([p.revenue.total, p.costOfSales.total, p.selling.total, p.admin.total, p.finance.total].map(n)).toEqual([200000, 100000, 10000, 60005, -8000]);
    expect(n(p.netProfit)).toBe(37995);
  });
});

describe("closing the year", () => {
  it("closes income and expenses into retained earnings on 31 December", async () => {
    const gl = await generalLedger();
    const closing = gl.entries.find((e) => e.kind === "closing" && e.date.getTime() === YEAR_END.getTime())!;
    expect(closing.memo).toBe("Income and expenses of 2018 closed to retained earnings");
    expect(closing.lines.at(-1)).toMatchObject({ code: CODES.retained });
    expect(n(closing.lines.at(-1)!.credit)).toBe(37995);
    expect(n(closing.lines.reduce((s, l) => s.plus(l.debit).minus(l.credit), new Decimal(0)))).toBe(0);
  });

  it("shows the balance sheet accounts closed on 31 December and opened on 1 January, for the record", async () => {
    const gl = await generalLedger();
    const closed = gl.entries.find((e) => e.kind === "carry" && e.ref === "Closing balances" && e.date.getTime() === YEAR_END.getTime())!;
    const opened = gl.entries.find((e) => e.kind === "carry" && e.ref === "Opening balances" && e.date.getTime() === d("2019-01-01").getTime())!;
    expect(lines(opened)).toEqual(lines(closed).map(([code, v]) => [code, -v]));
    expect(lines(opened)).toContainEqual([CODES.retained, -37995]);
    expect(lines(opened)).toContainEqual([CODES.stock, 100000]);
    // The first entry of 2019 is the opening one.
    expect(gl.entries.find((e) => e.date >= d("2019-01-01"))).toBe(opened);
  });

  it("starts 2019 with income and expenses at zero, and each balance where 2018 ended", async () => {
    const gl = await generalLedger();
    const ended = trialBalance(gl, YEAR_END, YEAR_START);
    const next = trialBalance(gl, d("2019-01-31"), d("2019-01-01"));
    const row = (tb: typeof ended, code: string) => tb.rows.find((r) => r.account.code === code);
    // 2018 ends before its closing: sales still show.
    expect(n(row(ended, CODES.sales)!.credit)).toBe(200000);
    expect(row(next, CODES.sales)).toBeUndefined();
    expect(n(row(next, CODES.retained)!.opening.credit)).toBe(37995);
    for (const r of ended.rows.filter((x) => !["REVENUE", "COST_OF_SALES", "SELLING", "ADMIN", "FINANCE", "OTHER_INCOME", "INCOME_TAX"].includes(x.account.section))) {
      if (r.account.code === CODES.retained || (r.debit.isZero() && r.credit.isZero())) continue;
      const o = row(next, r.account.code)!;
      expect([r.account.code, n(o.opening.debit.minus(o.opening.credit))]).toEqual([r.account.code, n(r.debit.minus(r.credit))]);
    }
    for (const tb of [ended, next]) {
      expect(n(tb.opening.debit)).toBe(n(tb.opening.credit));
      expect(n(tb.moves.debit)).toBe(n(tb.moves.credit));
      expect(n(tb.debit)).toBe(n(tb.credit));
    }
  });

  it("balances the balance sheet before and after the closing", async () => {
    const gl = await generalLedger();
    const atEnd = balanceSheet(gl, YEAR_END);
    expect([n(atEnd.profitThisYear), n(atEnd.earlierProfit)]).toEqual([37995, 0]);
    expect(n(atEnd.totalAssets)).toBe(n(atEnd.totalLiabilities.plus(atEnd.totalEquity)));
    const later = balanceSheet(gl, d("2019-01-31"));
    expect(n(later.equity.lines.find((l) => l.account.code === CODES.retained)!.amount)).toBe(37995);
    expect(n(later.earlierProfit)).toBe(0);
    expect(n(later.totalAssets)).toBe(n(later.totalLiabilities.plus(later.totalEquity)));
  });

  it("books the computer's sale against its value in the books: a loss of 1,000", async () => {
    const gl = await generalLedger();
    const sale = entryOf(gl.entries, /^Asset sold or scrapped · YE Computer/)!;
    // 24,000 less three months of 1,000 is 21,000 in the books, sold for 20,000.
    expect(lines(sale)).toEqual([[moneyCode({ id: egp, kind: "BANK" }), 20000], [CODES.depreciationToDate, 3000], [CODES.fixedAssets, -24000], [CODES.assetSales, 1000]]);
  });
});

describe("closed books", () => {
  it("refuses changes dated in a closed period, and allows them after it", async () => {
    await setClosedThrough(YEAR_END);
    const expense = { category: "Rent", description: null, payee: null, amount: "1000", vat: "0", accountId: egp, reference: null };
    await expect(recordExpense({ ...expense, date: d("2018-12-15") })).rejects.toThrow(/closed up to 31 Dec 2018/);
    await expect(cancelInvoice(firstInvoice)).rejects.toThrow(/closed/);
    await expect(deleteCustomerPayment(firstPayment)).rejects.toThrow(/closed/);
    const later = await recordExpense({ ...expense, date: d("2019-01-05") });
    await deleteExpense(later.id);
    await setClosedThrough(null);
  });
});

describe("depreciation schedule", () => {
  it("charges each month once it has ended, and the last month takes the rounding", () => {
    const a = { acquiredOn: d("2020-01-20"), cost: 1000, salvage: 0, lifeMonths: 3, disposedOn: null };
    expect(depreciationSchedule(a, d("2020-02-28")).map((r) => [r.date.toISOString().slice(0, 10), n(r.amount)])).toEqual([["2020-01-31", 333.33]]);
    expect(depreciationSchedule(a, d("2030-01-01")).map((r) => n(r.amount))).toEqual([333.33, 333.33, 333.34]);
  });
});
