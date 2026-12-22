import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseInputDate } from "@/lib/dates";
import { addOpeningStock } from "@/lib/services/inventory";
import { addQuoteLine, confirmQuote, createQuote, declineQuote } from "@/lib/services/quotes";
import { availability, reservationsFor } from "@/lib/services/reservations";
import {
  cancelDeliveryNote,
  createDeliveryNote,
  deliveryNoteToInvoice,
  releaseDeliveryNote,
  removeDeliveryLine,
  updateDeliveryLine,
  updateDeliveryNote,
} from "@/lib/services/delivery-notes";

// Valid-until dates far ahead keep these quotations reserving whatever day the tests run.
const d = (s: string) => parseInputDate(s)!;
const num = (v: { toString(): string }) => Number(v.toString());
const FAR = d("2099-12-31");
let serial = 1000;
const next = () => String(++serial);

let itemA: number, itemB: number, customer: number;
const reserved = async (item: number) => num((await availability([item])).get(item)!.reserved);

beforeAll(async () => {
  itemA = (await db.item.create({ data: { code: "DN-ITEM-A", name: "Delivered Linalool" } })).id;
  itemB = (await db.item.create({ data: { code: "DN-ITEM-B", name: "Delivered Vanillin" } })).id;
  customer = (await db.customer.create({ data: { name: "Delivery Customer" } })).id;
  await addOpeningStock({ itemId: itemA, qty: 100, unitCostEgp: 50, date: d("2026-01-01"), expiryDate: null, supplierBatchNo: null });
  await addOpeningStock({ itemId: itemB, qty: 20, unitCostEgp: 300, date: d("2026-01-01"), expiryDate: null, supplierBatchNo: null });
});

async function quote(lines: [number, string, string][], confirm = true) {
  const q = await createQuote(customer, d("2026-03-01"), FAR);
  for (const [itemId, qty, unitPrice] of lines) await addQuoteLine(q.id, { itemId, qty, unitPrice });
  if (confirm) await confirmQuote(q.id);
  return q;
}

describe("delivery notes", () => {
  it("is made from a confirmed quotation, with the number the user typed, and keeps its products reserved", async () => {
    const q = await quote([[itemA, "30", "80"], [itemB, "5", "500"]]);
    expect(await reserved(itemA)).toBe(30);

    const n = await createDeliveryNote(q.id, { number: " 000731 ", date: d("2026-03-05"), carrier: "Ahmed, truck 1234" });
    expect(n.number).toBe("000731");
    expect(n.status).toBe("OPEN");
    const lines = await db.deliveryNoteLine.findMany({ where: { noteId: n.id }, orderBy: { id: "asc" } });
    expect(lines.map((l) => [l.itemId, num(l.qty), num(l.unitPrice)])).toEqual([[itemA, 30, 80], [itemB, 5, 500]]);
    expect((await db.quote.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("ACCEPTED");

    // The quotation no longer reserves, the delivery note does, so the amount held doesn't change.
    expect(await reserved(itemA)).toBe(30);
    expect((await reservationsFor(itemA)).map((r) => [r.kind, r.number, num(r.qty)])).toEqual([["delivery", n.number, 30]]);

    // Only one at a time.
    await expect(createDeliveryNote(q.id, { number: next(), date: d("2026-03-05") })).rejects.toThrow(/Only open or confirmed/);
  });

  it("turns into a draft invoice with the delivered quantities, the quotation's prices and the note's number", async () => {
    const q = await quote([[itemA, "40", "90"], [itemB, "4", "450"]]);
    const n = await createDeliveryNote(q.id, { number: next(), date: d("2026-03-06") });
    const [la, lb] = await db.deliveryNoteLine.findMany({ where: { noteId: n.id }, orderBy: { id: "asc" } });
    // Less went out than was quoted.
    await updateDeliveryLine(n.id, la.id, "35");
    await removeDeliveryLine(n.id, lb.id);
    await expect(removeDeliveryLine(n.id, la.id)).rejects.toThrow(/at least one product/);

    const inv = await deliveryNoteToInvoice(n.id);
    const full = await db.invoice.findUniqueOrThrow({ where: { id: inv.id }, include: { lines: true, deliveryNote: true, quote: true } });
    expect(full.status).toBe("DRAFT");
    expect(full.deliveryNoteNo).toBe(n.number);
    // The supply date is typed in by whoever makes the invoice, never filled in.
    expect(full.supplyDate).toBeNull();
    expect(full.deliveryNote?.id).toBe(n.id);
    expect(full.quote?.id).toBe(q.id);
    expect(full.lines.map((l) => [l.itemId, num(l.qty), num(l.unitPrice)])).toEqual([[itemA, 35, 90]]);
    expect((await db.deliveryNote.findUniqueOrThrow({ where: { id: n.id } })).status).toBe("INVOICED");

    // The draft holds the stock now, not the note.
    expect((await reservationsFor(itemA)).filter((r) => r.kind === "delivery" && r.number === n.number)).toEqual([]);
    await expect(deliveryNoteToInvoice(n.id)).rejects.toThrow(/already been invoiced/);
    await expect(updateDeliveryLine(n.id, la.id, "1")).rejects.toThrow(/not yet invoiced/);

    // Deleting the draft lets the note be invoiced again.
    await releaseDeliveryNote(inv.id);
    await db.invoice.delete({ where: { id: inv.id } });
    expect(await db.deliveryNote.findUniqueOrThrow({ where: { id: n.id } })).toMatchObject({ status: "OPEN", invoiceId: null });
    const again = await deliveryNoteToInvoice(n.id, "NON_TAXED");
    expect(await db.invoice.findUniqueOrThrow({ where: { id: again.id } })).toMatchObject({ kind: "NON_TAXED", deliveryNoteNo: n.number });
  });

  it("is cancelled without losing its number, and the quotation is confirmed again", async () => {
    const q = await quote([[itemA, "10", "80"]]);
    const n = await createDeliveryNote(q.id, { number: next(), date: d("2026-03-07") });
    await cancelDeliveryNote(n.id);
    expect((await db.deliveryNote.findUniqueOrThrow({ where: { id: n.id } })).status).toBe("CANCELLED");
    expect((await db.quote.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("CONFIRMED");
    await expect(deliveryNoteToInvoice(n.id)).rejects.toThrow(/cancelled/);

    // A cancelled note keeps its number, so the next one needs another.
    await expect(createDeliveryNote(q.id, { number: n.number, date: d("2026-03-08") })).rejects.toThrow(/already used/);
    const second = await createDeliveryNote(q.id, { number: next(), date: d("2026-03-08") });
    expect(second.number).not.toBe(n.number);
  });

  it("never makes up a number: it must be typed, and not used before", async () => {
    const q = await quote([[itemA, "2", "80"]]);
    await expect(createDeliveryNote(q.id, { number: "", date: d("2026-03-09") })).rejects.toThrow(/number is required/);
    await expect(createDeliveryNote(q.id, { number: "   ", date: d("2026-03-09") })).rejects.toThrow(/number is required/);
    await expect(createDeliveryNote(q.id, { number: "000731", date: d("2026-03-09") })).rejects.toThrow(/000731 is already used/);
    // Nothing changed on the quotation when it was refused.
    expect((await db.quote.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("CONFIRMED");

    // A typo can be fixed while the note isn't invoiced, and the invoice carries the fixed number.
    const n = await createDeliveryNote(q.id, { number: "8801", date: d("2026-03-09") });
    const keep = { date: d("2026-03-09"), deliverTo: null, carrier: null, notes: null };
    await expect(updateDeliveryNote(n.id, { ...keep, number: "000731" })).rejects.toThrow(/already used/);
    await expect(updateDeliveryNote(n.id, { ...keep, number: "" })).rejects.toThrow(/required/);
    await updateDeliveryNote(n.id, { ...keep, number: "8801" });
    await updateDeliveryNote(n.id, { ...keep, number: "8810" });
    const inv = await deliveryNoteToInvoice(n.id);
    expect((await db.invoice.findUniqueOrThrow({ where: { id: inv.id } })).deliveryNoteNo).toBe("8810");
  });

  it("checks free stock for an open quotation, and refuses declined or empty ones", async () => {
    const big = await quote([[itemB, "1000", "500"]], false);
    await expect(createDeliveryNote(big.id, { number: next(), date: d("2026-03-09") })).rejects.toThrow(/is free/);
    await expect(createDeliveryNote(big.id, { number: next(), date: d("2026-03-09"), allowShort: true })).resolves.toBeTruthy();

    const empty = await createQuote(customer, d("2026-03-01"), FAR);
    await expect(createDeliveryNote(empty.id, { number: next(), date: d("2026-03-09") })).rejects.toThrow(/Add products/);

    const declined = await quote([[itemA, "1", "80"]], false);
    await declineQuote(declined.id);
    await expect(createDeliveryNote(declined.id, { number: next(), date: d("2026-03-09") })).rejects.toThrow(/Only open or confirmed/);

    const early = await quote([[itemA, "1", "80"]], false);
    await expect(createDeliveryNote(early.id, { number: next(), date: d("2026-02-01") })).rejects.toThrow(/before the quotation/);
  });
});
