import type { InvoiceKind } from "@prisma/client";
import { db } from "@/lib/db";
import { vatRateFor } from "@/lib/costing";
import { today } from "@/lib/dates";
import { UserError } from "./errors";
import { draftNumber } from "./invoice-numbers";
import { DRAFT_NOTE, isDraftNote } from "@/lib/delivery-number";
import { assertOpen } from "./lock";
import { ShortError } from "./quotes";
import { availability, shortages } from "./reservations";

/**
 * Delivery notes (إذن تسليم). Once the customer accepts a quotation, a delivery note goes out with the
 * goods, with the quotation's products and quantities. Its number is typed in by the user, the serial
 * printed on the paper note from their own book; the system never makes one up. The invoice is then made
 * from the delivery note and carries its number. Until it is invoiced the note's products stay reserved
 * for the customer; the stock itself leaves the batches when the invoice is posted, as before.
 *
 * In the books the sale belongs to the day the goods went out. Until the invoice is posted, the note
 * counts as a sale on its date: goods out of stock at their average cost when the note was made, and
 * the sale's value as goods delivered not yet invoiced (1240). Posting the invoice replaces it.
 */

/** A draft, or a confirmed note not yet invoiced: its details and products can still change. */
async function openNote(id: number) {
  const n = await db.deliveryNote.findUniqueOrThrow({ where: { id } });
  if (n.status !== "DRAFT" && n.status !== "OPEN") throw new UserError("Only delivery notes not yet invoiced can be changed.");
  return n;
}

/** The serial on the paper delivery note, as typed. Required, and used by one note only (a cancelled one keeps it). */
async function checkNumber(number: string | undefined | null, exceptId?: number) {
  const n = number?.trim();
  if (!n || isDraftNote(n)) throw new UserError("Delivery note number is required.");
  const other = await db.deliveryNote.findUnique({ where: { number: n } });
  if (other && other.id !== exceptId) throw new UserError(`Delivery note number ${n} is already used.`);
  return n;
}

/**
 * Make the draft delivery note for an open or confirmed quotation, and mark the quotation accepted. A
 * confirmed quotation's reservation passes to the draft. An open one is checked for free stock first, as
 * when confirming it, unless the caller allows a shortage (an admin). The draft has no number yet: it is
 * typed in when the note is confirmed (a number can be given now, and still changed until then).
 */
export async function createDeliveryNote(quoteId: number, input: { number?: string | null; date?: Date; deliverTo?: string | null; carrier?: string | null; notes?: string | null; allowShort?: boolean }) {
  const q = await db.quote.findUniqueOrThrow({ where: { id: quoteId }, include: { customer: true, lines: { include: { item: true }, orderBy: { id: "asc" } } } });
  if (q.status !== "OPEN" && q.status !== "CONFIRMED") throw new UserError("Only open or confirmed quotations can get a delivery note.");
  if (!q.lines.length) throw new UserError("Add products to the quotation before making a delivery note.");
  if (q.status === "OPEN") {
    const short = await shortages(q.lines, { quoteId });
    if (short.length && !input.allowShort) throw new ShortError(short);
  }
  const number = input.number?.trim() ? await checkNumber(input.number) : null;
  const date = input.date ?? today();
  if (date < q.date) throw new UserError("The delivery note can't be dated before the quotation.");
  const costs = await availability(q.lines.map((l) => l.itemId));
  return db.$transaction(async (tx) => {
    await assertOpen(tx, date);
    // Only flip it if unchanged, so two people doing this at once can't both succeed.
    const { count } = await tx.quote.updateMany({ where: { id: quoteId, status: q.status }, data: { status: "ACCEPTED" } });
    if (count !== 1) throw new UserError("Only open or confirmed quotations can get a delivery note.");
    const created = await tx.deliveryNote.create({
      data: {
        number: number ?? `${DRAFT_NOTE}${crypto.randomUUID()}`,
        status: "DRAFT",
        quoteId,
        customerId: q.customerId,
        date,
        deliverTo: input.deliverTo?.trim() || null,
        carrier: input.carrier?.trim() || null,
        notes: input.notes?.trim() || null,
        lines: { create: q.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitPrice: l.unitPrice, unitCost: costs.get(l.itemId)?.avgCost?.toDecimalPlaces(4).toString() ?? null })) },
      },
    });
    return number ? created : tx.deliveryNote.update({ where: { id: created.id }, data: { number: `${DRAFT_NOTE}${created.id}` } });
  });
}

/**
 * Confirm a draft: the goods go out under the number typed in, the serial on the paper delivery note.
 * From then it counts in the books on its date, and can be invoiced.
 */
export async function confirmDeliveryNote(id: number, number: string) {
  const n = await db.deliveryNote.findUniqueOrThrow({ where: { id } });
  if (n.status !== "DRAFT") throw new UserError("Only a draft delivery note can be confirmed.");
  const typed = await checkNumber(number, id);
  await assertOpen(db, n.date);
  const { count } = await db.deliveryNote.updateMany({ where: { id, status: "DRAFT" }, data: { status: "OPEN", number: typed } });
  if (count !== 1) throw new UserError("Only a draft delivery note can be confirmed.");
}

/** The number is left as it is when none is given, as on a draft whose number is asked for on confirming. */
export async function updateDeliveryNote(id: number, data: { number?: string | null; date: Date; deliverTo: string | null; carrier: string | null; notes: string | null }) {
  const n = await openNote(id);
  const number = data.number == null && n.status === "DRAFT" ? n.number : await checkNumber(data.number, id);
  const q = await db.quote.findUniqueOrThrow({ where: { id: n.quoteId } });
  if (data.date < q.date) throw new UserError("The delivery note can't be dated before the quotation.");
  await assertOpen(db, n.date, data.date);
  return db.deliveryNote.update({ where: { id }, data: { ...data, number } });
}

/** What actually went out, when it differs from the quotation. */
export async function updateDeliveryLine(id: number, lineId: number, qty: string) {
  await assertOpen(db, (await openNote(id)).date);
  await db.deliveryNoteLine.update({ where: { id: lineId, noteId: id }, data: { qty } });
}

export async function removeDeliveryLine(id: number, lineId: number) {
  await assertOpen(db, (await openNote(id)).date);
  if ((await db.deliveryNoteLine.count({ where: { noteId: id } })) <= 1) throw new UserError("A delivery note needs at least one product. Cancel it instead.");
  await db.deliveryNoteLine.delete({ where: { id: lineId, noteId: id } });
}

/**
 * The goods didn't go: the note is kept, marked cancelled, so its number isn't reused, and the
 * quotation goes back to confirmed, holding its products again, so a new note can be made. A draft
 * never had a number, so it is simply deleted.
 */
export async function cancelDeliveryNote(id: number) {
  const n = await openNote(id);
  if (n.status === "OPEN") await assertOpen(db, n.date);
  await db.$transaction(async (tx) => {
    const { count } = n.status === "DRAFT"
      ? await tx.deliveryNote.deleteMany({ where: { id, status: "DRAFT" } })
      : await tx.deliveryNote.updateMany({ where: { id, status: "OPEN" }, data: { status: "CANCELLED" } });
    if (count !== 1) throw new UserError("Only delivery notes not yet invoiced can be changed.");
    await tx.quote.update({ where: { id: n.quoteId }, data: { status: "CONFIRMED", confirmedAt: new Date() } });
  });
  return n;
}

/**
 * Make the draft invoice, taxed or not, with the note's products and quantities at the quotation's
 * prices, and the note's number filled in as the invoice's delivery note number. The supply date is left for whoever makes the invoice to type in. The draft then holds
 * the reservation, and can still be changed before posting.
 */
export async function deliveryNoteToInvoice(id: number, as?: InvoiceKind) {
  return db.$transaction(async (tx) => {
    const n = await tx.deliveryNote.findUniqueOrThrow({ where: { id }, include: { quote: true, lines: { orderBy: { id: "asc" } } } });
    if (n.status === "DRAFT") throw new UserError("Confirm the delivery note with its number before making the invoice.");
    if (n.status !== "OPEN") throw new UserError("This delivery note has already been invoiced or cancelled.");
    const q = n.quote;
    const kind = as ?? q.kind;
    const created = await tx.invoice.create({
      data: {
        number: `${draftNumber(0)}-${crypto.randomUUID()}`,
        kind,
        customerId: n.customerId,
        // Invoiced the day the goods went out, or today if that was later.
        date: n.date > today() ? n.date : today(),
        vatRate: vatRateFor(kind),
        deliveryNoteNo: n.number,
        notes: q.notes,
        lines: { create: n.lines.map((l) => ({ itemId: l.itemId, lotId: null, qty: l.qty, unitPrice: l.unitPrice })) },
      },
    });
    const invoice = await tx.invoice.update({ where: { id: created.id }, data: { number: draftNumber(created.id) } });
    const { count } = await tx.deliveryNote.updateMany({ where: { id, status: "OPEN" }, data: { status: "INVOICED", invoiceId: invoice.id } });
    if (count !== 1) throw new UserError("This delivery note has already been invoiced or cancelled.");
    await tx.quote.update({ where: { id: q.id }, data: { invoiceId: invoice.id } });
    return invoice;
  });
}

/** A draft invoice made from a delivery note was deleted: the note can be invoiced again, and holds its products again. */
export async function releaseDeliveryNote(invoiceId: number) {
  await db.deliveryNote.updateMany({ where: { invoiceId, status: "INVOICED" }, data: { status: "OPEN", invoiceId: null } });
}
