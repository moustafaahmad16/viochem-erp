import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseInputDate } from "@/lib/dates";
import { shipmentTerms } from "@/lib/payment-terms";
import { supplierAccounts } from "@/lib/services/accounts";
import { createShipment } from "@/lib/services/inventory";
import { addOrderLine, createOrder, shipFromOrder } from "@/lib/services/orders";

// Dates in 2041 keep these document numbers apart from the other test files.
const d = (s: string) => parseInputDate(s)!;
const base = { currency: "USD", fxRate: "50", orderDate: d("2041-03-01"), etd: null, eta: null, supplierInvoiceNo: null, allocation: "VALUE" as const, notes: null };

let supplier: number, item: number;

beforeAll(async () => {
  supplier = (await db.supplier.create({ data: { name: "Terms Supplier", currency: "USD", paymentTermsDays: 60 } })).id;
  item = (await db.item.create({ data: { code: "TERMS-ITEM", name: "Terms Geraniol" } })).id;
});

describe("payment terms on a shipment", () => {
  it("are needed on every new shipment, with a due day when on credit", () => {
    const ordered = d("2041-03-01");
    expect(() => shipmentTerms(null, null, ordered)).toThrow("Choose how the supplier is paid");
    expect(() => shipmentTerms("LATER", null, ordered)).toThrow("Choose how the supplier is paid");
    expect(() => shipmentTerms("CREDIT", null, ordered)).toThrow("Enter the day payment is due on credit.");
    expect(() => shipmentTerms("CREDIT", d("2041-02-28"), ordered)).toThrow("can't be before the order date");
    expect(shipmentTerms("CREDIT", d("2041-04-15"), ordered)).toEqual({ paymentTerms: "CREDIT", dueDate: d("2041-04-15") });
    // In advance is due on the order date, whatever due day was typed.
    expect(shipmentTerms("ADVANCE", d("2041-05-01"), ordered)).toEqual({ paymentTerms: "ADVANCE", dueDate: ordered });
    // Shipments made before terms were asked for can still be saved without them.
    expect(shipmentTerms(null, null, ordered, { optional: true })).toEqual({ paymentTerms: null, dueDate: null });
  });

  it("set when the supplier's bill is due", async () => {
    await expect(createShipment({ ...base, supplierId: supplier, paymentTerms: null, dueDate: null })).rejects.toThrow("Choose how the supplier is paid");

    const credit = await createShipment({ ...base, supplierId: supplier, paymentTerms: "CREDIT", dueDate: d("2041-04-20") });
    const advance = await createShipment({ ...base, supplierId: supplier, paymentTerms: "ADVANCE", dueDate: null });
    expect(credit.paymentTerms).toBe("CREDIT");
    expect(advance.dueDate).toEqual(d("2041-03-01"));
    for (const s of [credit, advance]) await db.shipmentLine.create({ data: { shipmentId: s.id, itemId: item, qty: 10, unitPrice: 5 } });

    const [acc] = await supplierAccounts({ id: supplier });
    const due = (ref: string) => acc.accounts[0].bills.find((b) => b.label === ref)?.dueDate;
    expect(due(credit.ref)).toEqual(d("2041-04-20"));
    expect(due(advance.ref)).toEqual(d("2041-03-01"));
  });

  it("are needed on a shipment made from a purchase order too", async () => {
    const po = await createOrder({ supplierId: supplier, date: d("2041-02-01"), expectedDate: null, notes: null });
    const line = await addOrderLine(po.id, { itemId: item, qty: 100, unitPrice: 5 });
    const lines = [{ orderLineId: line.id, qty: 40 }];
    await expect(shipFromOrder(po.id, { fxRate: "50", orderDate: d("2041-03-01"), paymentTerms: null, lines })).rejects.toThrow("Choose how the supplier is paid");
    await expect(shipFromOrder(po.id, { fxRate: "50", orderDate: d("2041-03-01"), paymentTerms: "CREDIT", lines })).rejects.toThrow("Enter the day payment is due");
    const s = await shipFromOrder(po.id, { fxRate: "50", orderDate: d("2041-03-01"), paymentTerms: "CREDIT", dueDate: d("2041-05-01"), lines });
    expect(s.paymentTerms).toBe("CREDIT");
    expect(s.dueDate).toEqual(d("2041-05-01"));
  });
});
