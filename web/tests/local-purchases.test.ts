import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseInputDate } from "@/lib/dates";
import { supplierAccounts } from "@/lib/services/accounts";
import { generalLedger } from "@/lib/services/gl";
import { createLocalPurchase, receiveShipment } from "@/lib/services/inventory";
import { addOrderLine, createOrder, shipFromOrder } from "@/lib/services/orders";
import { recordSupplierPayment } from "@/lib/services/payments";
import { vatReturn } from "@/lib/services/vat";

// Dates in 2042 keep these document numbers and books apart from the other test files.
const d = (s: string) => parseInputDate(s)!;
const n = (v: { toString(): string } | null | undefined) => (v == null ? null : Number(v.toString()));
const base = { orderDate: d("2042-03-02"), supplierInvoiceNo: "INV-77", notes: null, paymentTerms: "CREDIT", dueDate: d("2042-04-01") };

let supplier: number, item: number, bank: number;

beforeAll(async () => {
  supplier = (await db.supplier.create({ data: { name: "Local Chemicals Cairo", currency: "EGP", country: "Egypt" } })).id;
  item = (await db.item.create({ data: { code: "LOCAL-ITEM", name: "Local Ethanol" } })).id;
  bank = (await db.moneyAccount.create({ data: { name: "Local bank", openingBalance: 100000, openingDate: d("2042-01-01") } })).id;
});

describe("a local purchase", () => {
  it("is numbered LP, in EGP, with the VAT % from the supplier's invoice", async () => {
    await expect(createLocalPurchase({ ...base, supplierId: supplier, vatRate: "-1" })).rejects.toThrow("VAT must be a percentage");
    await expect(createLocalPurchase({ ...base, supplierId: supplier, vatRate: "abc" })).rejects.toThrow("VAT must be a percentage");
    await expect(createLocalPurchase({ ...base, supplierId: supplier, vatRate: "14", paymentTerms: null })).rejects.toThrow("Choose how the supplier is paid");
    await expect(createLocalPurchase({ ...base, supplierId: supplier, vatRate: "14", invoiceDate: d("2042-03-01") })).rejects.toThrow("can't be before the order date");

    const p = await createLocalPurchase({ ...base, supplierId: supplier, vatRate: "14" });
    expect(p.ref).toBe("LP-2042-0001");
    expect([p.local, p.currency, n(p.fxRate), n(p.vatRate), p.status]).toEqual([true, "EGP", 1, 14, "ORDERED"]);
  });

  it("is owed to the supplier with its VAT, goes into stock without it, and is paid like any bill", async () => {
    const p = await createLocalPurchase({ ...base, supplierId: supplier, vatRate: "14", orderDate: d("2042-03-10"), dueDate: d("2042-04-10") });
    await db.shipmentLine.create({ data: { shipmentId: p.id, itemId: item, qty: 100, unitPrice: 50, supplierBatchNo: "B-1" } });
    // Delivery paid apart from the supplier's invoice goes into the goods' cost.
    await db.shipmentCharge.create({ data: { shipmentId: p.id, kind: "Inland transport", amountEgp: 200, amount: 200, date: d("2042-03-12"), accountId: bank } });

    const bill = async () => (await supplierAccounts({ id: supplier }))[0].accounts[0].bills.find((b) => b.label === p.ref)!;
    expect(n((await bill()).amount)).toBe(5700);

    await receiveShipment(p.id, d("2042-03-12"));
    const lot = await db.lot.findFirstOrThrow({ where: { shipmentLine: { shipmentId: p.id } } });
    // 5,000 of goods and 200 of delivery over 100 units: the VAT is reclaimed, so it isn't cost.
    expect(n(lot.unitCostEgp)).toBe(52);

    // 1% withholding tax on the 5,000 before VAT is kept back; the rest is paid.
    await recordSupplierPayment(supplier, { date: d("2042-03-20"), amount: "5650", wht: "50", currency: "EGP", fxRate: "1", method: "BANK_TRANSFER", reference: null, notes: null, accountId: bank, shipmentId: p.id });
    expect(n((await bill()).outstanding)).toBe(0);
  });

  it("books the goods, the VAT to reclaim and what is owed, and the VAT return lists it as a purchase", async () => {
    const gl = await generalLedger();
    const entry = gl.entries.find((e) => e.memo === "Local purchase from Local Chemicals Cairo" && e.date.getTime() === d("2042-03-10").getTime())!;
    const lines = entry.lines.map((l) => [l.code, n(l.debit), n(l.credit)]);
    expect(lines).toEqual([
      ["1320", 5000, 0],
      ["1410", 700, 0],
      ["2110", 0, 5700],
    ]);
    const march = vatReturn(gl, d("2042-03-01"), d("2042-03-31"));
    expect(march.purchases.map((r) => [r.kind, n(r.base), n(r.vat)])).toEqual([
      ["purchase", 5000, 700],
    ]);
  });

  it("can come from a purchase order in EGP, and not from one in another currency", async () => {
    const po = await createOrder({ supplierId: supplier, date: d("2042-05-01"), expectedDate: null, currency: "EGP", notes: null });
    const line = await addOrderLine(po.id, { itemId: item, qty: 20, unitPrice: 10 });
    const p = await shipFromOrder(po.id, { local: true, vatRate: "0", fxRate: "1", orderDate: d("2042-05-03"), paymentTerms: "ADVANCE", lines: [{ orderLineId: line.id, qty: 20 }] });
    expect([p.ref.startsWith("LP-2042-"), p.local, n(p.vatRate), p.purchaseOrderId]).toEqual([true, true, 0, po.id]);

    const usd = await createOrder({ supplierId: supplier, date: d("2042-05-01"), expectedDate: null, currency: "USD", notes: null });
    const usdLine = await addOrderLine(usd.id, { itemId: item, qty: 5, unitPrice: 10 });
    await expect(shipFromOrder(usd.id, { local: true, vatRate: "14", fxRate: "1", paymentTerms: "ADVANCE", lines: [{ orderLineId: usdLine.id, qty: 5 }] })).rejects.toThrow("make an import shipment instead");
  });
});
