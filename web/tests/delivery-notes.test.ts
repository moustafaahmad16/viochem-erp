import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseInputDate } from "@/lib/dates";
import { addOpeningStock } from "@/lib/services/inventory";
import { addQuoteLine, confirmQuote, createQuote, declineQuote } from "@/lib/services/quotes";
import { availability, reservationsFor } from "@/lib/services/reservations";
import {
  cancelDeliveryNote,
  confirmDeliveryNote,
  createDeliveryNote,
  deliveryNoteToInvoice,
  releaseDeliveryNote,
  removeDeliveryLine,
  updateDeliveryLine,
  updateDeliveryNote,
} from "@/lib/services/delivery-notes";
import { isDraftNote } from "@/lib/delivery-number";

// Valid-until dates far ahead keep these quotations reserving whatever day the tests run.
const d = (s: string) => parseInputDate(s)!;
const num = (v: { toString(): string }) => Number(v.toString());
const FAR = d("2099-12-31");
let serial = 1000;
const next = () => String(++serial);
/** Make the draft from the quotation, then confirm it with a typed number, as the user does. */
async function deliver(quoteId: number, input: Omit<Parameters<typeof createDeliveryNote>[1], "number"> & { number?: string }) {
  const draft = await createDeliveryNote(quoteId, { ...input, number: null });
  await confirmDeliveryNote(draft.id, input.number ?? next());
  return db.deliveryNote.findUniqueOrThrow({ where: { id: draft.id } });
}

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
  it("is made from a confirmed quotation as a draft, confirmed with the number the user types, and keeps its products reserved", async () => {
    const q = await quote([[itemA, "30", "80"], [itemB, "5", "500"]]);
    expect(await reserved(itemA)).toBe(30);

    const draft = await createDeliveryNote(q.id, { date: d("2026-03-05"), carrier: "Ahmed, truck 1234" });
    expect(draft.status).toBe("DRAFT");
    expect(isDraftNote(draft.number)).toBe(true);
    // The draft holds the products already, and can't be invoiced before it has its number.
    expect(await reserved(itemA)).toBe(30);
    await expect(deliveryNoteToInvoice(draft.id)).rejects.toThrow(/Confirm the delivery note/);

    await confirmDeliveryNote(draft.id, " 000731 ");
    const n = await db.deliveryNote.findUniqueOrThrow({ where: { id: draft.id } });
    expect(n.number).toBe("000731");
    expect(n.status).toBe("OPEN");
    await expect(confirmDeliveryNote(n.id, "000732")).rejects.toThrow(/Only a draft/);
    const lines = await db.deliveryNoteLine.findMany({ where: { noteId: n.id }, orderBy: { id: "asc" } });
    expect(lines.map((l) => [l.itemId, num(l.qty), num(l.unitPrice)])).toEqual([[itemA, 30, 80], [itemB, 5, 500]]);
    expect((await db.quote.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("ACCEPTED");

    // The quotation no longer reserves, the delivery note does, so the amount held doesn't change.
    expect(await reserved(itemA)).toBe(30);
    expect((await reservationsFor(itemA)).map((r) => [r.kind, r.number, num(r.qty)])).toEqual([["delivery", n.number, 30]]);

    // Only one at a time.
    await expect(createDeliveryNote(q.id, { date: d("2026-03-05") })).rejects.toThrow(/Only open or confirmed/);
  });

  it("turns into a draft invoice with the delivered quantities, the quotation's prices and the note's number", async () => {
    const q = await quote([[itemA, "40", "90"], [itemB, "4", "450"]]);
    const n = await deliver(q.id, { date: d("2026-03-06") });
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
    const n = await deliver(q.id, { date: d("2026-03-07") });
    await cancelDeliveryNote(n.id);
    expect((await db.deliveryNote.findUniqueOrThrow({ where: { id: n.id } })).status).toBe("CANCELLED");
    expect((await db.quote.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("CONFIRMED");
    await expect(deliveryNoteToInvoice(n.id)).rejects.toThrow(/cancelled/);

    // A cancelled note keeps its number, so the next one needs another.
    const second = await createDeliveryNote(q.id, { date: d("2026-03-08") });
    await expect(confirmDeliveryNote(second.id, n.number)).rejects.toThrow(/already used/);
    await confirmDeliveryNote(second.id, next());
  });

  it("deletes a draft instead of cancelling it, since it has no number to keep", async () => {
    const q = await quote([[itemA, "3", "80"]]);
    const draft = await createDeliveryNote(q.id, { date: d("2026-03-07") });
    await cancelDeliveryNote(draft.id);
    expect(await db.deliveryNote.findUnique({ where: { id: draft.id } })).toBeNull();
    expect((await db.quote.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("CONFIRMED");
    // The quotation reserves its products again.
    expect((await reservationsFor(itemA)).some((r) => r.kind === "quote" && r.number === q.number)).toBe(true);
  });

  it("never makes up a number: it must be typed, and not used before", async () => {
    const q = await quote([[itemA, "2", "80"]]);
    const draft = await createDeliveryNote(q.id, { date: d("2026-03-09") });
    await expect(confirmDeliveryNote(draft.id, "")).rejects.toThrow(/number is required/);
    await expect(confirmDeliveryNote(draft.id, "   ")).rejects.toThrow(/number is required/);
    await expect(confirmDeliveryNote(draft.id, draft.number)).rejects.toThrow(/number is required/);
    await expect(confirmDeliveryNote(draft.id, "000731")).rejects.toThrow(/000731 is already used/);
    // Still a draft when refused.
    expect((await db.deliveryNote.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe("DRAFT");
    // Saving a draft's details leaves it without a number.
    const keep = { date: d("2026-03-09"), deliverTo: null, carrier: "Hassan", notes: null };
    await updateDeliveryNote(draft.id, { ...keep, number: null });
    expect((await db.deliveryNote.findUniqueOrThrow({ where: { id: draft.id } })).number).toBe(draft.number);
    await confirmDeliveryNote(draft.id, "8801");

    // A typo can be fixed while the note isn't invoiced, and the invoice carries the fixed number.
    const n = await db.deliveryNote.findUniqueOrThrow({ where: { id: draft.id } });
    const keep2 = keep;
    await expect(updateDeliveryNote(n.id, { ...keep2, number: "000731" })).rejects.toThrow(/already used/);
    await expect(updateDeliveryNote(n.id, { ...keep2, number: "" })).rejects.toThrow(/required/);
    await updateDeliveryNote(n.id, { ...keep2, number: "8801" });
    await updateDeliveryNote(n.id, { ...keep2, number: "8810" });
    const inv = await deliveryNoteToInvoice(n.id);
    expect((await db.invoice.findUniqueOrThrow({ where: { id: inv.id } })).deliveryNoteNo).toBe("8810");
  });

  it("checks free stock for an open quotation, and refuses declined or empty ones", async () => {
    const big = await quote([[itemB, "1000", "500"]], false);
    await expect(createDeliveryNote(big.id, { date: d("2026-03-09") })).rejects.toThrow(/is free/);
    await expect(createDeliveryNote(big.id, { date: d("2026-03-09"), allowShort: true })).resolves.toBeTruthy();

    const empty = await createQuote(customer, d("2026-03-01"), FAR);
    await expect(createDeliveryNote(empty.id, { date: d("2026-03-09") })).rejects.toThrow(/Add products/);

    const declined = await quote([[itemA, "1", "80"]], false);
    await declineQuote(declined.id);
    await expect(createDeliveryNote(declined.id, { date: d("2026-03-09") })).rejects.toThrow(/Only open or confirmed/);

    const early = await quote([[itemA, "1", "80"]], false);
    await expect(createDeliveryNote(early.id, { date: d("2026-02-01") })).rejects.toThrow(/before the quotation/);
  });
});
