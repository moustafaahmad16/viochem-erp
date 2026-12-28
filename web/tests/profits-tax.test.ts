import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseInputDate } from "@/lib/dates";
import { PROFITS_TAX } from "@/lib/costing";
import { accountLedgers } from "@/lib/services/banking";
import { CODES, generalLedger, totals, trialBalance } from "@/lib/services/gl";
import { createShipment, receiveShipment } from "@/lib/services/inventory";
import { addCharge, settleCharge } from "@/lib/services/shipment-costs";

// 2031 dates keep these books apart from the other test files, which share the database.
const d = (s: string) => parseInputDate(s)!;
const n = (v: { toString(): string }) => Number(v.toString());
const START = d("2031-01-01");
const END = d("2031-12-31");
let bank: number, shipment: number, item: number;

const balance = async (code: string) => {
  const t = totals(await generalLedger(), { from: START, to: END }).get(code);
  return t ? n(t.debit.minus(t.credit)) : 0;
};
const charge = (over: Partial<Parameters<typeof addCharge>[1]>) =>
  addCharge(shipment, { kind: PROFITS_TAX, description: null, currency: "EGP", amount: "1", fxRate: null, estimated: false, date: d("2031-02-01"), accountId: bank, ...over });

beforeAll(async () => {
  bank = (await db.moneyAccount.create({ data: { name: "PT EGP bank", openingBalance: 1000000, openingDate: START } })).id;
  const supplier = (await db.supplier.create({ data: { name: "PT Supplier", currency: "USD" } })).id;
  item = (await db.item.create({ data: { code: "PT-ITEM", name: "Citric acid" } })).id;
  shipment = (await createShipment({ supplierId: supplier, currency: "USD", fxRate: "50", orderDate: d("2031-01-05"), etd: null, eta: null, supplierInvoiceNo: null, allocation: "VALUE", notes: null, paymentTerms: "ADVANCE", dueDate: null })).id;
  await db.shipmentLine.create({ data: { shipmentId: shipment, itemId: item, qty: 1000, unitPrice: 10 } });
});

describe("commercial and industrial profits tax (أ.ت.ص) on a shipment", () => {
  it("has its own current-asset account, 1460, with a debit balance", async () => {
    const a = await db.ledgerAccount.findUniqueOrThrow({ where: { code: CODES.profitsTaxWithheld } });
    expect([a.code, a.name, a.section]).toEqual(["1460", "Withholding tax (commercial and industrial profits)", "CURRENT_ASSETS"]);
  });

  it("debits 1460 and credits the bank, and stays out of the goods' cost", async () => {
    await charge({ amount: "5000" });
    await addCharge(shipment, { kind: "Customs duty", description: null, currency: "EGP", amount: "50000", fxRate: null, estimated: false, date: d("2031-02-01"), accountId: bank });
    expect(await balance("1460")).toBe(5000);
    expect(await balance("1320")).toBe(550000); // goods 500,000 + duty 50,000, no tax
    const [b] = await accountLedgers({ id: bank });
    expect(b.balance.toNumber()).toBe(945000);

    await receiveShipment(shipment, d("2031-02-05"));
    const lot = await db.lot.findFirstOrThrow({ where: { itemId: item } });
    expect(n(lot.unitCostEgp)).toBe(550);
    expect(await balance("1460")).toBe(5000);
  });

  it("added after the goods are in, it still leaves their cost alone", async () => {
    await charge({ amount: "3000", date: d("2031-02-10") });
    expect(await balance("1460")).toBe(8000);
    const lot = await db.lot.findFirstOrThrow({ where: { itemId: item } });
    expect(n(lot.unitCostEgp)).toBe(550);
    expect(await db.shipmentCostAdjustment.count({ where: { shipmentId: shipment } })).toBe(0);
  });

  it("books an estimate as owed in 2130 until the invoice comes", async () => {
    await charge({ amount: "1000", estimated: true, accountId: null });
    expect(await balance("1460")).toBe(9000);
    expect(await balance("2130")).toBe(-1000);
    const est = await db.shipmentCharge.findFirstOrThrow({ where: { shipmentId: shipment, kind: PROFITS_TAX, estimated: true } });
    await settleCharge(shipment, est.id, { amount: "1200", fxRate: null, date: d("2031-02-20"), accountId: bank, description: null });
    expect(await balance("1460")).toBe(9200);
    expect(await balance("2130")).toBe(0);

    const tb = trialBalance(await generalLedger(), END);
    expect(n(tb.debit)).toBe(n(tb.credit));
  });
});
