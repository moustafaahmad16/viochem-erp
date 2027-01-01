"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/components/forms";
import { date, decimal, fail, int, optionalDate, required, text } from "@/lib/actions";
import { canSeeMoney, requireAccess, requireMoney } from "@/lib/auth";
import { shipmentDateProblem } from "@/lib/dates";
import { shipmentTerms } from "@/lib/payment-terms";
import { db } from "@/lib/db";
import { UserError } from "@/lib/services/errors";
import { assertOpen } from "@/lib/services/lock";
import { addBatchLine, batchesMissing, removeCertificate, saveBatch, splitBatch } from "@/lib/services/batches";
import { addShipmentDocument, documentType, removeShipmentDocument } from "@/lib/services/documents";
import { createLocalPurchase as createLocal, createShipment as create, localVatRate, receiveShipment as receive } from "@/lib/services/inventory";
import { advanceWarning } from "@/lib/services/advances";
import { addCharge as add, correctArrivalRate as correctRate, removeCharge as remove, settleCharge as settle } from "@/lib/services/shipment-costs";
import { logActivity } from "@/lib/activity";

const ALLOCATIONS = ["VALUE", "QUANTITY"] as const;
const STATUSES = ["ORDERED", "IN_TRANSIT", "AT_CUSTOMS"] as const;

function allocation(fd: FormData) {
  const a = text(fd, "allocation") ?? "VALUE";
  if (!ALLOCATIONS.includes(a as never)) throw new UserError("Choose how to spread the charges.");
  return a as (typeof ALLOCATIONS)[number];
}

function checkDates(etd: Date | null, eta: Date | null, arrival: Date | null) {
  const problem = shipmentDateProblem(etd, eta, arrival);
  if (problem) throw new UserError(problem);
}

// A role that hides money still moves a shipment along, fills in its batches and documents and receives it,
// but never adds prices, costs or exchange rates: those steps call requireMoney, and updateShipment keeps them.
export async function createShipment(_: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:shipments");
  await requireMoney();
  let id: number;
  try {
    const etd = optionalDate(fd, "etd");
    const eta = optionalDate(fd, "eta");
    checkDates(etd, eta, null);
    id = (
      await create({
        supplierId: int(fd, "supplierId", "Supplier"),
        currency: required(fd, "currency", "Currency"),
        fxRate: decimal(fd, "fxRate", "Exchange rate"),
        orderDate: date(fd, "orderDate", "Order date"),
        etd,
        eta,
        supplierInvoiceNo: text(fd, "supplierInvoiceNo"),
        acidNumber: text(fd, "acidNumber"),
        allocation: allocation(fd),
        notes: text(fd, "notes"),
        paymentTerms: text(fd, "paymentTerms"),
        dueDate: optionalDate(fd, "dueDate"),
      })
    ).id;
  } catch (e) {
    return fail(e);
  }
  await logActivity("Created shipment", "shipment", id);
  revalidatePath("/shipments");
  redirect(`/shipments/${id}`);
}

/** A local purchase: bought in Egypt, in EGP, with VAT on the supplier's invoice. It opens on the same page as a shipment. */
export async function createLocalPurchase(_: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:shipments");
  await requireMoney();
  let id: number;
  try {
    id = (
      await createLocal({
        supplierId: int(fd, "supplierId", "Supplier"),
        orderDate: date(fd, "orderDate", "Order date"),
        invoiceDate: optionalDate(fd, "invoiceDate"),
        supplierInvoiceNo: text(fd, "supplierInvoiceNo"),
        vatRate: text(fd, "vatRate") ?? "",
        notes: text(fd, "notes"),
        paymentTerms: text(fd, "paymentTerms"),
        dueDate: optionalDate(fd, "dueDate"),
      })
    ).id;
  } catch (e) {
    return fail(e);
  }
  await logActivity("Created local purchase", "shipment", id);
  revalidatePath("/local-purchases");
  redirect(`/shipments/${id}?tab=products`);
}

async function editable(id: number) {
  const s = await db.shipment.findUniqueOrThrow({ where: { id } });
  if (s.status === "RECEIVED") throw new UserError("This shipment is already received, so its products can't change.");
  await assertOpen(db, s.invoiceDate ?? s.orderDate);
  return s;
}

export async function updateShipment(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:shipments");
  try {
    const s = await db.shipment.findUniqueOrThrow({ where: { id } });
    const etd = optionalDate(fd, "etd");
    const eta = optionalDate(fd, "eta");
    checkDates(etd, eta, s.arrivalDate);
    const invoiceDate = optionalDate(fd, "invoiceDate");
    // The goods are owed from the invoice date (or the order date), at the shipment's rate: those can't move in closed books.
    const orderDate = s.status === "RECEIVED" ? s.orderDate : date(fd, "orderDate", "Order date");
    // Once a shipment has payment terms they stay set; older shipments may still leave them empty.
    const terms = shipmentTerms(text(fd, "paymentTerms"), optionalDate(fd, "dueDate"), orderDate, { optional: !s.paymentTerms });
    const sees = await canSeeMoney();
    // A local purchase has no voyage or customs; its supplier's invoice carries VAT instead.
    const vatRate = s.local && sees ? localVatRate(text(fd, "vatRate")).toString() : s.vatRate.toString();
    const common = s.local
      ? { invoiceDate, ...terms, supplierInvoiceNo: text(fd, "supplierInvoiceNo"), notes: text(fd, "notes"), vatRate }
      : { etd, eta, invoiceDate, ...terms, supplierInvoiceNo: text(fd, "supplierInvoiceNo"), acidNumber: text(fd, "acidNumber"), notes: text(fd, "notes") };
    const fxRate = s.status === "RECEIVED" || !sees ? s.fxRate.toString() : decimal(fd, "fxRate", "Exchange rate");
    const before = s.invoiceDate ?? s.orderDate;
    const after = invoiceDate ?? orderDate;
    if (before.getTime() !== after.getTime() || fxRate !== s.fxRate.toString() || !s.vatRate.eq(vatRate)) await assertOpen(db, before, after);
    if (s.local && invoiceDate && invoiceDate < orderDate) throw new UserError("The supplier's invoice date can't be before the order date.");
    if (s.status === "RECEIVED") {
      await db.shipment.update({ where: { id }, data: common });
    } else {
      const status = required(fd, "status", "Status");
      if (!STATUSES.includes(status as never)) throw new UserError("Choose a status.");
      await db.shipment.update({
        where: { id },
        data: {
          ...common,
          status: status as (typeof STATUSES)[number],
          fxRate,
          allocation: sees ? allocation(fd) : s.allocation,
          orderDate,
        },
      });
    }
  } catch (e) {
    return fail(e);
  }
  await logActivity("Edited shipment", "shipment", id);
  revalidatePath(`/shipments/${id}`);
  return { ok: "Saved." };
}

/** One click on the progress bar: ordered, in transit or at customs. Receiving has its own button. */
export async function setShipmentStatus(id: number, status: string) {
  await requireAccess("edit:shipments");
  if (!STATUSES.includes(status as never)) throw new UserError("Choose a status.");
  const s = await editable(id);
  // Goods bought locally don't travel or pass customs: they are ordered, then received.
  if (s.local && status !== "ORDERED") throw new UserError("A local purchase is ordered, then received.");
  await db.shipment.update({ where: { id }, data: { status: status as (typeof STATUSES)[number] } });
  await logActivity("Changed shipment status", "shipment", id, { detail: { ORDERED: "Ordered", IN_TRANSIT: "In transit", AT_CUSTOMS: "At customs" }[status as (typeof STATUSES)[number]] });
  revalidatePath(`/shipments/${id}`);
  revalidatePath("/shipments");
}

/** The certificate file in a form, if one was chosen. */
async function certificate(fd: FormData) {
  const file = fd.get("certificate");
  if (!(file instanceof File) || file.size === 0) return null;
  return { name: file.name, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) };
}

const batchDetails = async (fd: FormData) => ({
  supplierBatchNo: text(fd, "supplierBatchNo"),
  manufactureDate: optionalDate(fd, "manufactureDate"),
  expiryDate: optionalDate(fd, "expiryDate"),
  certificate: await certificate(fd),
});

export async function addLine(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:shipments");
  await requireMoney();
  try {
    await addBatchLine(id, {
      itemId: int(fd, "itemId", "Product"),
      qty: decimal(fd, "qty", "Quantity"),
      unitPrice: decimal(fd, "unitPrice", "Price", { allowZero: true }),
      ...(await batchDetails(fd)),
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/shipments/${id}`);
  return { ok: "Product added." };
}

export async function updateBatch(id: number, lineId: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:shipments");
  try {
    await saveBatch(id, lineId, await batchDetails(fd));
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/shipments/${id}`);
  revalidatePath("/stock/batches");
  return { ok: "Batch saved." };
}

export async function splitLine(id: number, lineId: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:shipments");
  try {
    await splitBatch(id, lineId, decimal(fd, "qty", "Quantity"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/shipments/${id}`);
  return { ok: "Batch added. Fill in its batch number." };
}

export async function deleteCertificate(id: number, documentId: number) {
  await requireAccess("edit:shipments");
  await removeCertificate(id, documentId);
  revalidatePath(`/shipments/${id}`);
}

export async function removeLine(id: number, lineId: number) {
  await requireAccess("edit:shipments");
  await editable(id);
  await db.shipmentLine.delete({ where: { id: lineId, shipmentId: id } });
  revalidatePath(`/shipments/${id}`);
}

const rate = (fd: FormData) => (text(fd, "fxRate") ? decimal(fd, "fxRate", "Exchange rate") : null);
// "Paid from" lists bank and cash accounts by id, and customs brokers' advances as "adv:<id>".
const paidFrom = (fd: FormData) => {
  const v = text(fd, "accountId");
  if (v?.startsWith("adv:")) return { accountId: null, advanceAccountId: Number(v.slice(4)) };
  return { accountId: v ? Number(v) : null, advanceAccountId: null };
};
/** Saved, with a warning (never a refusal) when a broker's advance has gone below zero. */
const saved = async (ok: string, from: { advanceAccountId: number | null }): Promise<FormState> => {
  const warning = from.advanceAccountId ? await advanceWarning(from.advanceAccountId) : null;
  return warning ? { ok, warning } : { ok };
};

// Costs can change after receiving: what is still in stock takes the change, sales already made keep their cost.
export async function addCharge(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:shipments");
  await requireMoney();
  const estimated = text(fd, "status") === "estimate";
  const from = estimated ? { accountId: null, advanceAccountId: null } : paidFrom(fd);
  let detail = "";
  try {
    detail = `${required(fd, "kind", "Charge")}: ${text(fd, "currency") ?? "EGP"} ${decimal(fd, "amount", "Amount")}${estimated ? " (estimate)" : ""}`;
    await add(id, {
      kind: required(fd, "kind", "Charge"),
      description: text(fd, "description"),
      currency: text(fd, "currency") ?? "EGP",
      amount: decimal(fd, "amount", "Amount"),
      fxRate: (text(fd, "currency") ?? "EGP") === "EGP" ? null : rate(fd),
      estimated,
      date: optionalDate(fd, "date"),
      ...from,
    });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Added a charge to shipment", "shipment", id, { detail });
  revalidatePath(`/shipments/${id}`);
  return estimated ? { ok: "Estimate added. Enter the actual invoice when it arrives." } : saved("Charge added.", from);
}

/** The invoice for an estimated cost arrived: record the actual amount and how it was paid. */
export async function settleCharge(id: number, chargeId: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:shipments");
  await requireMoney();
  const from = paidFrom(fd);
  try {
    const currency = text(fd, "currency");
    await settle(id, chargeId, {
      amount: decimal(fd, "amount", "Amount"),
      currency,
      fxRate: currency === "EGP" ? null : rate(fd),
      date: date(fd, "date", "Paid on"),
      ...from,
      description: text(fd, "description"),
    });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Entered the actual invoice for a charge on shipment", "shipment", id, { detail: `${text(fd, "currency") ?? ""} ${decimal(fd, "amount", "Amount")}`.trim() });
  revalidatePath(`/shipments/${id}`);
  return saved("Actual invoice saved.", from);
}

/** The arrival day's exchange rate was entered wrong: value the received goods again at the right one. */
export async function correctArrivalRate(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:shipments");
  await requireMoney();
  let detail = "";
  try {
    const before = await db.shipment.findUniqueOrThrow({ where: { id }, select: { fxRate: true } });
    const fxRate = decimal(fd, "fxRate", "Exchange rate");
    detail = `${before.fxRate.toString()} → ${fxRate}`;
    await correctRate(id, { fxRate, date: date(fd, "date", "Date") });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Corrected the arrival exchange rate of shipment", "shipment", id, { detail });
  revalidatePath(`/shipments/${id}`);
  return { ok: "Arrival rate corrected." };
}

export async function removeCharge(id: number, chargeId: number): Promise<FormState> {
  await requireAccess("edit:shipments");
  await requireMoney();
  try {
    await remove(id, chargeId);
  } catch (e) {
    return fail(e);
  }
  await logActivity("Removed a charge from shipment", "shipment", id);
  revalidatePath(`/shipments/${id}`);
  return { ok: "Removed." };
}

export async function receiveShipment(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:shipments");
  try {
    const missing = await batchesMissing(id);
    if (missing.length) {
      throw new UserError(
        `Every batch needs its batch number before receiving. Still missing:\n${missing.map((m) => `${m.product} (${m.qty.toString()} ${m.unit})`).join("\n")}`,
      );
    }
    // A role that hides money isn't asked for the rate: the shipment keeps the one it has.
    await receive(id, date(fd, "arrivalDate", "Arrival date"), (await canSeeMoney()) ? rate(fd) : null);
  } catch (e) {
    return fail(e);
  }
  await logActivity("Received shipment", "shipment", id);
  revalidatePath(`/shipments/${id}`);
  revalidatePath("/stock");
  revalidatePath("/stock/batches");
  return { ok: "Received. The stock is now available to sell." };
}

// Documents can be added and removed at any time, even after the shipment is received.
export async function uploadDocument(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:shipments");
  try {
    const choice = required(fd, "typeId", "Document type");
    const typeId = choice === "new" ? (await documentType(text(fd, "newType") ?? "")).id : Number(choice);
    const file = fd.get("file");
    if (!(file instanceof File) || file.size === 0) throw new UserError("Choose a file to upload.");
    await db.shipment.findUniqueOrThrow({ where: { id } });
    await addShipmentDocument(id, typeId, { name: file.name, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Uploaded a document to shipment", "shipment", id, { detail: (fd.get("file") as File | null)?.name ?? null });
  revalidatePath(`/shipments/${id}`);
  return { ok: "Document uploaded." };
}

export async function removeDocument(id: number, documentId: number) {
  await requireAccess("edit:shipments");
  await removeShipmentDocument(id, documentId);
  await logActivity("Removed a document from shipment", "shipment", id);
  revalidatePath(`/shipments/${id}`);
}
