import Decimal from "decimal.js";
import type { InvoiceKind } from "@prisma/client";
import { db, type Tx } from "@/lib/db";
import { addsToCost, checkVatRate, landedUnitCosts, pickLots, vatRateFor } from "@/lib/costing";
import { addDays, formatDate, today } from "@/lib/dates";
import { batchName, isExpired } from "./batches";
import { shipmentTerms } from "@/lib/payment-terms";
import { UserError } from "./errors";
import { draftNumber, isDraftNumber, takeInvoiceNumber } from "./invoice-numbers";
import { assertOpen } from "./lock";
import { nextNumber } from "./numbering";

const dec = (v: { toString(): string }) => new Decimal(v.toString());

async function lineCosts(tx: Tx, shipmentId: number) {
  const shipment = await tx.shipment.findUniqueOrThrow({
    where: { id: shipmentId },
    include: { lines: true, charges: true },
  });
  const costs = landedUnitCosts(
    shipment.lines.map((l) => ({ id: l.id, qty: dec(l.qty), unitPrice: dec(l.unitPrice) })),
    dec(shipment.fxRate),
    shipment.charges.filter(addsToCost).map((c) => dec(c.amountEgp)),
    shipment.allocation,
  );
  return { shipment, costs };
}

/**
 * Receive a shipment into stock: one new lot per line, costed with freight, duty and other charges.
 * The exchange rate on the arrival day fixes the goods' cost in EGP. When the supplier is paid later
 * at another rate, the difference is an exchange gain or loss, not a change in the cost of the goods.
 */
export async function receiveShipment(shipmentId: number, arrivalDate: Date, fxRate?: Decimal.Value | null) {
  return db.$transaction(async (tx) => {
    await assertOpen(tx, arrivalDate);
    if (fxRate != null) {
      const rate = new Decimal(fxRate);
      if (rate.lte(0)) throw new UserError("Exchange rate must be more than zero.");
      const s = await tx.shipment.findUniqueOrThrow({ where: { id: shipmentId } });
      if (s.status !== "RECEIVED" && s.currency !== "EGP" && !rate.eq(dec(s.fxRate))) await assertOpen(tx, s.invoiceDate ?? s.orderDate);
      if (s.status !== "RECEIVED" && s.currency !== "EGP") await tx.shipment.update({ where: { id: shipmentId }, data: { fxRate: rate.toString() } });
    }
    const { shipment, costs } = await lineCosts(tx, shipmentId);
    if (shipment.status === "RECEIVED") throw new UserError("This shipment has already been received.");
    if (!shipment.lines.length) throw new UserError("Add the products in this shipment before receiving it.");
    if (shipment.etd && arrivalDate < shipment.etd) throw new UserError("Arrival can't be before the departure date.");

    for (const line of shipment.lines) {
      const unitCost = costs.get(line.id)!;
      const lot = await tx.lot.create({
        data: {
          lotNo: await nextNumber(tx, "LOT", arrivalDate),
          itemId: line.itemId,
          shipmentLineId: line.id,
          receivedDate: arrivalDate,
          qtyReceived: line.qty,
          qtyOnHand: line.qty,
          unitCostEgp: unitCost.toFixed(4),
          expiryDate: line.expiryDate,
          manufactureDate: line.manufactureDate,
          supplierBatchNo: line.supplierBatchNo,
        },
      });
      await tx.stockMove.create({
        data: { lotId: lot.id, date: arrivalDate, kind: "RECEIPT", qty: line.qty, unitCostEgp: unitCost.toFixed(4), note: shipment.ref },
      });
    }
    await tx.shipment.update({ where: { id: shipmentId }, data: { status: "RECEIVED", arrivalDate } });
  });
}

/** Stock already on the shelf before VIOCHEM started using this app. */
export async function addOpeningStock(input: {
  itemId: number;
  qty: Decimal.Value;
  unitCostEgp: Decimal.Value;
  date: Date;
  expiryDate: Date | null;
  manufactureDate?: Date | null;
  supplierBatchNo: string | null;
}) {
  if (new Decimal(input.qty).lte(0)) throw new UserError("Quantity must be more than zero.");
  if (new Decimal(input.unitCostEgp).lt(0)) throw new UserError("Cost can't be negative.");
  return db.$transaction(async (tx) => {
    await assertOpen(tx, input.date);
    const lot = await tx.lot.create({
      data: {
        lotNo: await nextNumber(tx, "LOT", input.date),
        itemId: input.itemId,
        receivedDate: input.date,
        qtyReceived: input.qty.toString(),
        qtyOnHand: input.qty.toString(),
        unitCostEgp: input.unitCostEgp.toString(),
        expiryDate: input.expiryDate,
        manufactureDate: input.manufactureDate ?? null,
        supplierBatchNo: input.supplierBatchNo,
      },
    });
    await tx.stockMove.create({
      data: { lotId: lot.id, date: input.date, kind: "OPENING", qty: input.qty.toString(), unitCostEgp: input.unitCostEgp.toString(), note: "Opening stock" },
    });
    return lot;
  });
}

/** Correct a lot's quantity after a stock count. */
export async function adjustLot(lotId: number, countedQty: Decimal.Value, note: string) {
  const counted = new Decimal(countedQty);
  if (counted.lt(0)) throw new UserError("Counted quantity can't be negative.");
  if (!note.trim()) throw new UserError("Say why the quantity changed.");
  return db.$transaction(async (tx) => {
    await assertOpen(tx, today());
    const lot = await tx.lot.findUniqueOrThrow({ where: { id: lotId } });
    const diff = counted.minus(dec(lot.qtyOnHand));
    if (diff.isZero()) return;
    await tx.lot.update({ where: { id: lotId }, data: { qtyOnHand: counted.toString() } });
    await tx.stockMove.create({
      data: { lotId, date: today(), kind: "ADJUSTMENT", qty: diff.toString(), unitCostEgp: lot.unitCostEgp, note },
    });
  });
}

/**
 * Post a draft invoice: take the stock out of batches, earliest expiry first, and lock in the cost of
 * what was sold. Batches already expired on the invoice date are never sold.
 */
type StockLot = { id: number; qtyOnHand: Decimal.Value; expiryDate: Date | null; receivedDate: Date };

const sum = (lots: StockLot[]) => lots.reduce((s, l) => s.plus(l.qtyOnHand), new Decimal(0));

/** Batches that can be sold on a date: already in by then, and not expired. */
const sellableOn = <L extends StockLot>(lots: L[], on: Date) => lots.filter((l) => l.receivedDate <= on && !isExpired(l, on));

/**
 * Why the stock on an invoice's date can't cover a quantity, in words. Stock that came in after the
 * date can't be sold on it, so when that is the reason, it says from which day enough was in.
 */
function notEnough(item: { name: string; unit: string }, lots: StockLot[], need: Decimal, on: Date, inBatch: boolean) {
  const available = sum(sellableOn(lots, on));
  const expired = sum(lots.filter((l) => isExpired(l, on)));
  let text = `Not enough ${item.name} in stock${inBatch ? " in the chosen batch" : ""} on that date: ${available.toString()} ${item.unit} available.`;
  if (expired.gt(0)) text += ` Another ${expired.toString()} ${item.unit} has expired and can't be sold.`;
  let later = new Decimal(0);
  for (const lot of lots.filter((l) => l.receivedDate > on && !isExpired(l, l.receivedDate)).sort((a, b) => a.receivedDate.getTime() - b.receivedDate.getTime())) {
    later = later.plus(lot.qtyOnHand);
    if (available.plus(later).gte(need)) {
      text += ` More came in after that date: ${later.toString()} ${item.unit} by ${formatDate(lot.receivedDate)}. Change the invoice date to that day or later to sell it.`;
      break;
    }
  }
  return text;
}

/**
 * The products an invoice needs more of than the stock on its date holds, with the reason in words.
 * Posting refuses these whoever posts, so the invoice shows them first. Lines of the same product are
 * added up; a line on a chosen batch is checked against that batch.
 */
export async function stockOnDateProblems(lines: { itemId: number; lotId: number | null; qty: Decimal.Value | { toString(): string }; item: { name: string; unit: string } }[], on: Date) {
  const groups = new Map<string, { itemId: number; lotId: number | null; qty: Decimal; item: { name: string; unit: string } }>();
  for (const l of lines) {
    const key = `${l.itemId}:${l.lotId ?? ""}`;
    const g = groups.get(key) ?? { itemId: l.itemId, lotId: l.lotId, qty: new Decimal(0), item: l.item };
    groups.set(key, { ...g, qty: g.qty.plus(l.qty.toString()) });
  }
  const stock = await db.lot.findMany({ where: { itemId: { in: [...new Set(lines.map((l) => l.itemId))] }, qtyOnHand: { gt: 0 } } });
  return [...groups.values()].flatMap((g) => {
    const lots = stock.filter((l) => (g.lotId ? l.id === g.lotId : l.itemId === g.itemId)).map((l) => ({ ...l, qtyOnHand: dec(l.qtyOnHand) }));
    return pickLots(sellableOn(lots, on), g.qty) ? [] : [{ itemId: g.itemId, message: notEnough(g.item, lots, g.qty, on, !!g.lotId) }];
  });
}

export async function postInvoice(invoiceId: number) {
  return db.$transaction(async (tx) => {
    const invoice = await tx.invoice.findUniqueOrThrow({
      where: { id: invoiceId },
      include: { customer: true, lines: { include: { item: true } } },
    });
    if (invoice.status !== "DRAFT") throw new UserError("Only draft invoices can be posted.");
    await assertOpen(tx, invoice.date);
    if (!invoice.lines.length) throw new UserError("Add at least one product to the invoice.");
    // A draft gets its real number now, so deleted drafts leave no gaps. A typed number is kept.
    let number = invoice.number;
    if (isDraftNumber(number)) {
      do number = await takeInvoiceNumber(tx, invoice.kind);
      while (await tx.invoice.findUnique({ where: { number } }));
    }

    for (const line of invoice.lines) {
      const lots = await tx.lot.findMany({
        where: line.lotId ? { id: line.lotId } : { itemId: line.itemId, qtyOnHand: { gt: 0 } },
      });
      const chosen = line.lotId ? lots[0] : null;
      if (chosen && isExpired(chosen, invoice.date)) {
        throw new UserError(`Batch ${batchName(chosen)} of ${line.item.name} expired on ${formatDate(chosen.expiryDate)}, so it can't be sold.`);
      }
      const picks = pickLots(sellableOn(lots, invoice.date), dec(line.qty));
      if (!picks) throw new UserError(notEnough(line.item, lots, dec(line.qty), invoice.date, !!line.lotId));
      for (const pick of picks) {
        const lot = lots.find((l) => l.id === pick.lotId)!;
        await tx.lot.update({ where: { id: lot.id }, data: { qtyOnHand: { decrement: pick.qty.toString() } } });
        await tx.stockMove.create({
          data: {
            lotId: lot.id,
            date: invoice.date,
            kind: "SALE",
            qty: pick.qty.neg().toString(),
            unitCostEgp: lot.unitCostEgp,
            invoiceLineId: line.id,
            note: number,
          },
        });
      }
    }
    // The customer's withholding tax is booked when the invoice is posted: they owe the total less the tax,
    // and the tax waits in 1430 for their certificate.
    return tx.invoice.update({ where: { id: invoiceId }, data: { number, vatRate: vatRateFor(invoice.kind), status: "POSTED", postedAt: new Date(), dueDate: addDays(invoice.date, invoice.customer.paymentTermsDays), whtAtPosting: dec(invoice.whtRate).gt(0) } });
  });
}

/** Cancel a posted invoice and put its stock back into the same lots. */
export async function cancelInvoice(invoiceId: number) {
  return db.$transaction(async (tx) => {
    const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { lines: { include: { moves: { include: { lot: { include: { shipmentLine: true } } } } } } } });
    if (invoice.status !== "POSTED") throw new UserError("Only posted invoices can be cancelled.");
    await assertOpen(tx, invoice.date, today());
    if (await tx.creditNote.count({ where: { invoiceId, status: "POSTED" } })) throw new UserError("Cancel its credit notes first.");
    // A late shipment cost since the sale charged these units' share to cost of sales. They are back
    // in stock at the batch's new cost, so that share moves back from cost of sales to stock.
    const back = new Map<number, Decimal>();
    for (const move of invoice.lines.flatMap((l) => l.moves)) {
      await tx.lot.update({ where: { id: move.lotId }, data: { qtyOnHand: { increment: dec(move.qty).neg().toString() } } });
      const shipmentId = move.lot.shipmentLine?.shipmentId;
      const diff = dec(move.lot.unitCostEgp).minus(dec(move.unitCostEgp)).times(dec(move.qty).neg());
      if (shipmentId && !diff.isZero()) back.set(shipmentId, (back.get(shipmentId) ?? new Decimal(0)).plus(diff));
    }
    for (const [shipmentId, diff] of back) {
      const amount = diff.toDecimalPlaces(2);
      if (amount.isZero()) continue;
      await tx.shipmentCostAdjustment.create({ data: { shipmentId, date: today(), memo: `Invoice ${invoice.number} cancelled`, stockEgp: amount.toFixed(2), cogsEgp: amount.neg().toFixed(2) } });
    }
    await tx.stockMove.deleteMany({ where: { invoiceLineId: { in: invoice.lines.map((l) => l.id) } } });
    await tx.invoice.update({ where: { id: invoiceId }, data: { status: "CANCELLED" } });
  });
}

/**
 * Move a posted invoice to a later day, keeping its number. ETA refuses e-invoices issued too long
 * before they are sent, so an invoice entered late is dated the day it goes to ETA. Only invoices ETA
 * doesn't hold are moved. The books, VAT month and customer balance follow the new date on their
 * own; the stock it took leaves on the new day too, and it falls due by the customer's terms from then.
 */
export async function redateInvoice(invoiceId: number, date: Date) {
  return db.$transaction(async (tx) => {
    const invoice = await tx.invoice.findUniqueOrThrow({
      where: { id: invoiceId },
      include: { customer: true, creditNotes: true, lines: { include: { moves: { include: { lot: true } } } } },
    });
    if (invoice.status !== "POSTED") throw new UserError("Only posted invoices can be moved to another date.");
    if (!["NOT_SENT", "REJECTED", "INVALID"].includes(invoice.etaStatus)) throw new UserError("This invoice is with the tax authority, so its date can't change.");
    if (date.getTime() === invoice.date.getTime()) return invoice;
    if (date < invoice.date) throw new UserError(`An invoice can only be moved to a later date than ${formatDate(invoice.date)}.`);
    if (date > today()) throw new UserError("An invoice can't be dated in the future.");
    await assertOpen(tx, invoice.date, date);
    const credit = invoice.creditNotes.find((c) => c.status !== "CANCELLED" && c.date < date);
    if (credit) throw new UserError(`Credit note ${credit.number} is dated ${formatDate(credit.date)}, before ${formatDate(date)}. Cancel it or pick an earlier date.`);
    for (const move of invoice.lines.flatMap((l) => l.moves)) {
      if (isExpired(move.lot, date)) throw new UserError(`Batch ${batchName(move.lot)} expired on ${formatDate(move.lot.expiryDate)}, so it can't be sold on ${formatDate(date)}.`);
    }
    await tx.stockMove.updateMany({ where: { invoiceLineId: { in: invoice.lines.map((l) => l.id) } }, data: { date } });
    return tx.invoice.update({ where: { id: invoiceId }, data: { date, dueDate: addDays(date, invoice.customer.paymentTermsDays) } });
  });
}

/**
 * A draft invoice. Unless a number is typed in, it gets the next number of its kind when posted.
 * Non-taxed invoices carry no VAT or withholding tax.
 */
export async function createInvoice(
  customerId: number,
  date: Date,
  extra: { number?: string | null; deliveryNoteNo?: string | null; whtRate?: number; kind?: InvoiceKind } = {},
) {
  const kind = extra.kind ?? "TAXED";
  const typed = extra.number?.trim() || null;
  return db.$transaction(async (tx) => {
    if (typed) await uniqueInvoiceNumber(tx, typed);
    const taxes = { vatRate: vatRateFor(kind), whtRate: kind === "NON_TAXED" ? 0 : (extra.whtRate ?? 0) };
    const invoice = await tx.invoice.create({ data: { number: typed ?? `${draftNumber(0)}-${crypto.randomUUID()}`, kind, customerId, date, deliveryNoteNo: extra.deliveryNoteNo?.trim() || null, ...taxes } });
    return typed ? invoice : tx.invoice.update({ where: { id: invoice.id }, data: { number: draftNumber(invoice.id) } });
  });
}

/** Invoice numbers are unique, typed in or not. */
export async function uniqueInvoiceNumber(tx: Tx, number: string, except?: number) {
  if (isDraftNumber(number) && number !== (except ? draftNumber(except) : "")) throw new UserError("Invoice numbers can't start with DRAFT-. Leave it empty to number the invoice when it is posted.");
  const taken = await tx.invoice.findUnique({ where: { number } });
  if (taken && taken.id !== except) throw new UserError(`Invoice number ${number} is already used.`);
}

export async function createShipment(data: {
  supplierId: number;
  currency: string;
  fxRate: string;
  orderDate: Date;
  etd: Date | null;
  eta: Date | null;
  supplierInvoiceNo: string | null;
  acidNumber?: string | null;
  allocation: "VALUE" | "QUANTITY";
  notes: string | null;
  paymentTerms: string | null;
  dueDate: Date | null;
}) {
  if (new Decimal(data.fxRate).lte(0)) throw new UserError("Exchange rate must be more than zero.");
  const terms = shipmentTerms(data.paymentTerms, data.dueDate, data.orderDate);
  return db.$transaction(async (tx) => {
    await assertOpen(tx, data.orderDate);
    return tx.shipment.create({ data: { ...data, ...terms, ref: await nextNumber(tx, "SHP", data.orderDate) } });
  });
}

/** The VAT % for a local purchase, refused in words when it isn't one. */
export function localVatRate(v: string | null | undefined) {
  const rate = checkVatRate(v ?? "");
  if (!rate) throw new UserError("VAT must be a percentage from 0 to 100, such as 14.");
  return rate;
}

/**
 * A local purchase: goods bought from a supplier in Egypt, numbered LP-YYYY-0001. It is a shipment
 * that never travels: billed in EGP with no exchange rate, freight or customs, and the supplier's
 * invoice carries VAT (14%, or 0 when exempt), owed to them with the goods. It is then received
 * into stock and paid the same way as an import.
 */
export async function createLocalPurchase(data: {
  supplierId: number;
  orderDate: Date;
  invoiceDate?: Date | null;
  supplierInvoiceNo: string | null;
  vatRate: string;
  notes: string | null;
  paymentTerms: string | null;
  dueDate: Date | null;
}) {
  const vatRate = localVatRate(data.vatRate);
  if (data.invoiceDate && data.invoiceDate < data.orderDate) throw new UserError("The supplier's invoice date can't be before the order date.");
  const terms = shipmentTerms(data.paymentTerms, data.dueDate, data.orderDate);
  return db.$transaction(async (tx) => {
    await assertOpen(tx, data.invoiceDate ?? data.orderDate);
    return tx.shipment.create({
      data: {
        ref: await nextNumber(tx, "LP", data.orderDate),
        supplierId: data.supplierId,
        local: true,
        vatRate: vatRate.toString(),
        currency: "EGP",
        fxRate: "1",
        allocation: "VALUE",
        orderDate: data.orderDate,
        invoiceDate: data.invoiceDate ?? null,
        supplierInvoiceNo: data.supplierInvoiceNo,
        notes: data.notes,
        ...terms,
      },
    });
  });
}
