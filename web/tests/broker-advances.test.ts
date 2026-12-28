import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseInputDate } from "@/lib/dates";
import { advanceAccounts, advanceBalances, advanceWarning } from "@/lib/services/advances";
import { accountLedgers } from "@/lib/services/banking";
import { addAccount } from "@/lib/services/chart";
import { generalLedger, totals, trialBalance } from "@/lib/services/gl";
import { createShipment } from "@/lib/services/inventory";
import { createJournal } from "@/lib/services/journal";
import { addCharge, removeCharge, settleCharge } from "@/lib/services/shipment-costs";

// 2030 dates keep these books apart from the other test files, which share the database.
const d = (s: string) => parseInputDate(s)!;
const n = (v: { toString(): string }) => Number(v.toString());
const START = d("2030-01-01");
const END = d("2030-12-31");
let bank: number, brokerA: { id: number; code: string }, brokerB: { id: number; code: string }, shipment: number;

const balance = async (code: string) => {
  const t = totals(await generalLedger(), { from: START, to: END }).get(code);
  return t ? n(t.debit.minus(t.credit)) : 0;
};
const charge = (over: Partial<Parameters<typeof addCharge>[1]>) =>
  addCharge(shipment, { kind: "Customs clearance", description: null, currency: "EGP", amount: "1", fxRate: null, estimated: false, date: d("2030-02-01"), accountId: null, advanceAccountId: brokerA.id, ...over });

beforeAll(async () => {
  bank = (await db.moneyAccount.create({ data: { name: "BA EGP bank", openingBalance: 1000000, openingDate: START } })).id;
  const supplier = (await db.supplier.create({ data: { name: "BA Supplier", currency: "USD" } })).id;
  const item = (await db.item.create({ data: { code: "BA-ITEM", name: "Vanillin" } })).id;
  // The account VIOCHEM added to its chart, with a sub-account for each broker.
  const parent = await db.ledgerAccount.upsert({ where: { code: "1450" }, update: {}, create: { code: "1450", name: "Advances to customs brokers", section: "CURRENT_ASSETS" } });
  brokerA = await addAccount({ name: "Broker A", parentId: parent.id });
  brokerB = await addAccount({ name: "Broker B", parentId: parent.id });

  shipment = (await createShipment({ supplierId: supplier, currency: "USD", fxRate: "50", orderDate: d("2030-01-05"), etd: null, eta: null, supplierInvoiceNo: null, allocation: "VALUE", notes: null, paymentTerms: "ADVANCE", dueDate: null })).id;
  await db.shipmentLine.create({ data: { shipmentId: shipment, itemId: item, qty: 1000, unitPrice: 10 } });

  // EGP 100,000 sent to broker A for the local costs of the coming shipments.
  await createJournal({
    date: d("2030-01-10"),
    memo: "Sent to broker A",
    createdBy: null,
    lines: [
      { account: `L${brokerA.id}`, debit: "100000", credit: "", memo: null },
      { account: `M${bank}`, debit: "", credit: "100000", memo: null },
    ],
  });
});

describe("shipment costs paid by a customs broker from money sent to them", () => {
  it("lists each broker's sub-account under 1450, with what they hold", async () => {
    expect((await advanceAccounts()).map((a) => a.code)).toEqual([brokerA.code, brokerB.code]);
    const balances = await advanceBalances();
    expect(balances.map((b) => [b.code, n(b.balance)])).toEqual([[brokerA.code, 100000], [brokerB.code, 0]]);
  });

  it("takes a cost off the broker's advance, not off the bank a second time", async () => {
    await charge({ amount: "30000" });
    expect(await balance(brokerA.code)).toBe(70000);
    expect(await balance("1320")).toBe(530000); // goods 500,000 + clearance 30,000
    const [b] = await accountLedgers({ id: bank });
    expect(b.balance.toNumber()).toBe(900000); // only the 100,000 sent to the broker
    expect(await advanceWarning(brokerA.id)).toBeNull();
    const c = await db.shipmentCharge.findFirstOrThrow({ where: { shipmentId: shipment, kind: "Customs clearance" } });
    expect([c.accountId, c.advanceAccountId]).toEqual([null, brokerA.id]);
  });

  it("refuses foreign currency, both kinds of account at once, and accounts outside 1450", async () => {
    await expect(charge({ currency: "USD", amount: "100", fxRate: "50" })).rejects.toThrow(/in EGP/);
    await expect(charge({ amount: "100", accountId: bank })).rejects.toThrow(/not both/);
    const other = await db.ledgerAccount.findUniqueOrThrow({ where: { code: "1420" } });
    await expect(charge({ amount: "100", advanceAccountId: other.id })).rejects.toThrow(/under 1450/);
  });

  it("settles an estimate from the advance", async () => {
    await charge({ kind: "Port fees", amount: "5000", estimated: true, advanceAccountId: null });
    const port = await db.shipmentCharge.findFirstOrThrow({ where: { shipmentId: shipment, kind: "Port fees" } });
    await settleCharge(shipment, port.id, { amount: "6000", fxRate: null, date: d("2030-02-10"), accountId: null, advanceAccountId: brokerA.id, description: null });
    expect(await balance(brokerA.code)).toBe(64000);
    expect(await balance("2130")).toBe(0);
  });

  it("lets the broker pay more than they hold, with a warning, and the balance shows what VIOCHEM owes them", async () => {
    await charge({ kind: "Inland transport", amount: "70000", date: d("2030-02-15") });
    expect(await balance(brokerA.code)).toBe(-6000);
    expect(await advanceWarning(brokerA.id)).toMatch(/6000\.00 below zero/);

    const tb = trialBalance(await generalLedger(), END);
    expect(n(tb.debit)).toBe(n(tb.credit));
  });

  it("gives the advance back when the cost is removed", async () => {
    const c = await db.shipmentCharge.findFirstOrThrow({ where: { shipmentId: shipment, kind: "Inland transport" } });
    await removeCharge(shipment, c.id);
    expect(await balance(brokerA.code)).toBe(64000);
  });
});
