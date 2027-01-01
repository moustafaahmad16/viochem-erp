import Decimal from "decimal.js";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseInputDate } from "@/lib/dates";
import { accountLedgers } from "@/lib/services/banking";
import { generalLedger, totals, trialBalance } from "@/lib/services/gl";
import { createInvoice, createShipment, postInvoice, receiveShipment } from "@/lib/services/inventory";
import { recordSupplierPayment } from "@/lib/services/payments";
import { addCharge, correctArrivalRate, removeCharge, settleCharge } from "@/lib/services/shipment-costs";

// 2029 dates keep these books apart from the other test files, which share the database.
const d = (s: string) => parseInputDate(s)!;
const n = (v: { toString(): string }) => Number(v.toString());
const START = d("2029-01-01");
const END = d("2029-12-31");
let egp: number, eur: number, supplier: number, customer: number, item: number, shipment: number;

const balance = async (code: string, to = END) => {
  const t = totals(await generalLedger(), { from: START, to }).get(code);
  return t ? n(t.debit.minus(t.credit)) : 0;
};
const charge = (over: Partial<Parameters<typeof addCharge>[1]>) =>
  addCharge(shipment, { kind: "Freight", description: null, currency: "EGP", amount: "1", fxRate: null, estimated: false, date: d("2029-01-20"), accountId: egp, ...over });

beforeAll(async () => {
  egp = (await db.moneyAccount.create({ data: { name: "SC EGP bank", openingBalance: 1000000, openingDate: d("2029-01-01") } })).id;
  eur = (await db.moneyAccount.create({ data: { name: "SC EUR bank", currency: "EUR", openingBalance: 0 } })).id;
  supplier = (await db.supplier.create({ data: { name: "SC Supplier", currency: "USD" } })).id;
  customer = (await db.customer.create({ data: { name: "SC Customer" } })).id;
  item = (await db.item.create({ data: { code: "SC-ITEM", name: "Sodium benzoate" } })).id;

  // USD 10,000 of goods, ordered when the rate looked like 49.
  shipment = (await createShipment({ supplierId: supplier, currency: "USD", fxRate: "49", orderDate: d("2029-01-05"), etd: null, eta: null, supplierInvoiceNo: null, allocation: "VALUE", notes: null, paymentTerms: "ADVANCE", dueDate: null })).id;
  await db.shipmentLine.create({ data: { shipmentId: shipment, itemId: item, qty: 1000, unitPrice: 10 } });
});

describe("shipment costs in other currencies and estimates", () => {
  it("pays freight in USD at the rate on the day paid", async () => {
    await expect(charge({ currency: "USD", amount: "1000" })).rejects.toThrow(/exchange rate for USD/);
    await expect(charge({ currency: "USD", amount: "1000", fxRate: "50.5", accountId: eur })).rejects.toThrow(/holds EUR/);
    await charge({ currency: "USD", amount: "1000", fxRate: "50.5" });
    const c = await db.shipmentCharge.findFirstOrThrow({ where: { shipmentId: shipment, kind: "Freight" } });
    expect([c.currency, n(c.amount), n(c.amountEgp)]).toEqual(["USD", 1000, 50500]);

    const [bank] = await accountLedgers({ id: egp });
    expect(bank.ledger.find((m) => m.label === "Freight")?.amount.toNumber()).toBe(-50500);
  });

  it("carries estimates for invoices not here yet, and fixes the goods at the arrival day's rate", async () => {
    await charge({ kind: "Customs clearance", amount: "15000", estimated: true, accountId: null, date: d("2029-01-25") });
    await charge({ kind: "Insurance", currency: "USD", amount: "100", fxRate: "50", estimated: true, accountId: null, date: d("2029-01-25") });
    // On arrival, USD 1 = EGP 50: goods 500,000 + freight 50,500 + estimates 15,000 and 5,000 = 570,500 for 1,000 kg.
    await receiveShipment(shipment, d("2029-02-01"), "50");
    const lot = await db.lot.findFirstOrThrow({ where: { itemId: item } });
    expect(n(lot.unitCostEgp)).toBe(570.5);
    expect(await balance("2130", d("2029-02-10"))).toBe(-20000); // owed, invoices not yet received
  });

  it("puts the actual invoice's difference into stock for what is left, and cost of sales for what was sold", async () => {
    const inv = await createInvoice(customer, d("2029-02-05"));
    await db.invoiceLine.create({ data: { invoiceId: inv.id, itemId: item, qty: 400, unitPrice: 800 } });
    await postInvoice(inv.id);

    // Clearance comes in at 16,000: 1,000 more, 600 for the 600 kg in stock and 400 for the 400 kg sold.
    const clearance = await db.shipmentCharge.findFirstOrThrow({ where: { shipmentId: shipment, kind: "Customs clearance" } });
    await settleCharge(shipment, clearance.id, { amount: "16000", fxRate: null, date: d("2029-02-15"), accountId: egp, description: "Bill 77" });
    await expect(settleCharge(shipment, clearance.id, { amount: "16000", fxRate: null, date: d("2029-02-15"), accountId: egp, description: null })).rejects.toThrow(/already the actual/);

    // Insurance comes in at USD 110, paid when USD 1 = 51. The cost is USD 110 at the arrival rate of 50,
    // 500 more than the estimate; the extra 1 EGP a dollar (110) is an exchange loss.
    const insurance = await db.shipmentCharge.findFirstOrThrow({ where: { shipmentId: shipment, kind: "Insurance" } });
    await settleCharge(shipment, insurance.id, { amount: "110", fxRate: "51", date: d("2029-02-20"), accountId: egp, description: null });

    const adjustments = await db.shipmentCostAdjustment.findMany({ where: { shipmentId: shipment }, orderBy: { id: "asc" } });
    expect(adjustments.map((a) => [n(a.stockEgp), n(a.cogsEgp)])).toEqual([[600, 400], [300, 200]]);
    expect(n((await db.lot.findFirstOrThrow({ where: { itemId: item } })).unitCostEgp)).toBe(572);
    // The sale keeps the cost it was made at.
    expect(n((await db.stockMove.findFirstOrThrow({ where: { kind: "SALE", lot: { itemId: item } } })).unitCostEgp)).toBe(570.5);
  });

  it("books the supplier's rate change at payment as an exchange loss, not product cost", async () => {
    // Paid 3 months later at 52: 520,000 for goods costed at 500,000.
    await recordSupplierPayment(supplier, { date: d("2029-05-01"), amount: "10000", currency: "USD", fxRate: "52", shipmentId: shipment, accountId: egp, method: "BANK_TRANSFER", reference: null, notes: null });

    const gl = await generalLedger();
    for (const e of gl.entries) expect([e.ref, n(e.lines.reduce((s, l) => s.plus(l.debit).minus(l.credit), new Decimal(0)))]).toEqual([e.ref, 0]);
    const tb = trialBalance(gl, END);
    expect(n(tb.debit)).toBe(n(tb.credit));

    expect(await balance("6350")).toBe(20110); // 20,000 on the supplier, 110 on insurance
    expect(await balance("1310")).toBe(343200); // 600 kg at 572
    expect(await balance("5100")).toBe(228800); // 400 kg at 570.5, plus 400 and 200 of late costs
    expect(await balance("1320")).toBe(0);
    expect(await balance("2130")).toBe(0);
    expect(await balance("2110")).toBe(0);
    const [bank] = await accountLedgers({ id: egp });
    expect(bank.balance.toNumber()).toBe(1000000 - 50500 - 16000 - 5610 - 520000);
  });

  it("takes a removed cost back out of stock and cost of sales", async () => {
    await charge({ kind: "Port fees", amount: "2000", date: d("2029-06-01") });
    const port = await db.shipmentCharge.findFirstOrThrow({ where: { shipmentId: shipment, kind: "Port fees" } });
    expect(n((await db.lot.findFirstOrThrow({ where: { itemId: item } })).unitCostEgp)).toBe(574);
    await removeCharge(shipment, port.id);
    expect(n((await db.lot.findFirstOrThrow({ where: { itemId: item } })).unitCostEgp)).toBe(572);
    expect(await balance("1310")).toBe(343200);
    expect(await balance("5100")).toBe(228800);
    expect(await balance("1320")).toBe(0);
  });

  it("settles an EGP estimate with an invoice paid in USD, at the rate on the day paid", async () => {
    await charge({ kind: "Port fees", amount: "3000", estimated: true, accountId: null, date: d("2029-06-05") });
    const port = await db.shipmentCharge.findFirstOrThrow({ where: { shipmentId: shipment, kind: "Port fees" } });
    await expect(settleCharge(shipment, port.id, { amount: "70", currency: "USD", fxRate: null, date: d("2029-06-10"), accountId: egp, description: null })).rejects.toThrow(/exchange rate for USD/);

    // USD 70 at 50 = EGP 3,500 in all, 3.5 a kg: 2,100 for the 600 kg in stock and 1,400 for the 400 kg sold.
    await settleCharge(shipment, port.id, { amount: "70", currency: "USD", fxRate: "50", date: d("2029-06-10"), accountId: egp, description: null });
    const c = await db.shipmentCharge.findUniqueOrThrow({ where: { id: port.id } });
    expect([c.currency, n(c.amount), n(c.fxRate), n(c.amountEgp), n(c.estimateEgp!), c.paidFxRate]).toEqual(["USD", 70, 50, 3500, 3000, null]);
    expect(n((await db.lot.findFirstOrThrow({ where: { itemId: item } })).unitCostEgp)).toBe(575.5);
    expect(await balance("1310")).toBe(345300);
    expect(await balance("5100")).toBe(230200);
    expect(await balance("1320")).toBe(0);
    expect(await balance("2130")).toBe(0);
    expect(await balance("6350")).toBe(20110); // no exchange difference: the cost is at the rate paid
    const [bank] = await accountLedgers({ id: egp });
    expect(bank.ledger.find((m) => m.label === "Port fees")?.amount.toNumber()).toBe(-3500);
  });

  it("adds demurrage and storage to the goods' cost", async () => {
    // 1,000 of demurrage and 500 of storage: 1.5 a kg, 900 for the 600 kg in stock and 600 for the 400 kg sold.
    await charge({ kind: "Demurrage", amount: "1000", date: d("2029-07-01") });
    await charge({ kind: "Storage", amount: "500", date: d("2029-07-01") });
    expect(n((await db.lot.findFirstOrThrow({ where: { itemId: item } })).unitCostEgp)).toBe(577);
    expect(await balance("1310")).toBe(346200);
    expect(await balance("5100")).toBe(230800);
    const [bank] = await accountLedgers({ id: egp });
    expect(bank.ledger.find((m) => m.label === "Demurrage")?.amount.toNumber()).toBe(-1000);
    expect(bank.ledger.find((m) => m.label === "Storage")?.amount.toNumber()).toBe(-500);
  });

  it("corrects an arrival rate entered wrong, after receiving and before paying the supplier", async () => {
    // USD 2,000 of goods received at 48 when the rate was really 50; 100 kg sold before the correction.
    const other = (await db.item.create({ data: { code: "SC-RATE", name: "Citric acid" } })).id;
    const sh = (await createShipment({ supplierId: supplier, currency: "USD", fxRate: "48", orderDate: d("2029-07-01"), etd: null, eta: null, supplierInvoiceNo: null, allocation: "VALUE", notes: null, paymentTerms: "ADVANCE", dueDate: null })).id;
    await db.shipmentLine.create({ data: { shipmentId: sh, itemId: other, qty: 400, unitPrice: 5 } });
    await expect(correctArrivalRate(sh, { fxRate: "50", date: d("2029-07-20") })).rejects.toThrow(/isn't received yet/);
    await receiveShipment(sh, d("2029-07-10"), "48");
    const inv = await createInvoice(customer, d("2029-07-15"));
    await db.invoiceLine.create({ data: { invoiceId: inv.id, itemId: other, qty: 100, unitPrice: 400 } });
    await postInvoice(inv.id);
    const before = { stock: await balance("1310"), cogs: await balance("5100"), supplier: await balance("2110") };

    await expect(correctArrivalRate(sh, { fxRate: "48", date: d("2029-07-20") })).rejects.toThrow(/already the arrival rate/);
    await expect(correctArrivalRate(sh, { fxRate: "50", date: d("2029-07-05") })).rejects.toThrow(/before the goods arrived/);
    // 2 EGP more a dollar on USD 2,000 = 4,000 more, 10 a kg: 3,000 for the 300 kg in stock, 1,000 for the 100 kg sold.
    await correctArrivalRate(sh, { fxRate: "50", date: d("2029-07-20") });
    expect(n((await db.lot.findFirstOrThrow({ where: { itemId: other } })).unitCostEgp)).toBe(250);
    const adj = await db.shipmentCostAdjustment.findFirstOrThrow({ where: { shipmentId: sh } });
    expect([n(adj.stockEgp), n(adj.cogsEgp)]).toEqual([3000, 1000]);
    expect(await balance("1310") - before.stock).toBe(3000);
    expect(await balance("5100") - before.cogs).toBe(1000);
    expect(await balance("2110") - before.supplier).toBe(-4000); // owed USD 2,000, now valued at 50
    expect(await balance("1320")).toBe(0);
    // The sale keeps the cost it was made at.
    expect(n((await db.stockMove.findFirstOrThrow({ where: { kind: "SALE", lot: { itemId: other } } })).unitCostEgp)).toBe(240);

    // Paid at 50: no exchange difference left.
    const fxBefore = await balance("6350");
    await recordSupplierPayment(supplier, { date: d("2029-08-01"), amount: "2000", currency: "USD", fxRate: "50", shipmentId: sh, accountId: egp, method: "BANK_TRANSFER", reference: null, notes: null });
    expect(await balance("6350")).toBe(fxBefore);
    expect(await balance("2110")).toBe(0);
    const tb = trialBalance(await generalLedger(), END);
    expect(n(tb.debit)).toBe(n(tb.credit));
  });
});
