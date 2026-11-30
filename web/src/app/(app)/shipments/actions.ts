"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/components/forms";
import { date, decimal, fail, int, optionalDate, required, text } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import { shipmentDateProblem } from "@/lib/dates";
import { db } from "@/lib/db";
import { activeAccount } from "@/lib/services/banking";
import { UserError } from "@/lib/services/errors";
import { addBatchLine, batchesMissing, removeCertificate, saveBatch, splitBatch } from "@/lib/services/batches";
import { addShipmentDocument, documentType, removeShipmentDocument } from "@/lib/services/documents";
import { createShipment as create, receiveShipment as receive, recostShipment } from "@/lib/services/inventory";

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

export async function createShipment(_: FormState, fd: FormData): Promise<FormState> {
  await requireUser();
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
      })
    ).id;
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/shipments");
  redirect(`/shipments/${id}`);
}

async function editable(id: number) {
  const s = await db.shipment.findUniqueOrThrow({ where: { id } });
  if (s.status === "RECEIVED") throw new UserError("This shipment is already received, so its products can't change.");
  return s;
}

export async function updateShipment(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireUser();
  try {
    const s = await db.shipment.findUniqueOrThrow({ where: { id } });
    const etd = optionalDate(fd, "etd");
    const eta = optionalDate(fd, "eta");
    checkDates(etd, eta, s.arrivalDate);
    const common = { etd, eta, dueDate: optionalDate(fd, "dueDate"), supplierInvoiceNo: text(fd, "supplierInvoiceNo"), acidNumber: text(fd, "acidNumber"), notes: text(fd, "notes") };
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
          fxRate: decimal(fd, "fxRate", "Exchange rate"),
          allocation: allocation(fd),
          orderDate: date(fd, "orderDate", "Order date"),
        },
      });
    }
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/shipments/${id}`);
  return { ok: "Saved." };
}

/** One click on the progress bar: ordered, in transit or at customs. Receiving has its own button. */
export async function setShipmentStatus(id: number, status: string) {
  await requireUser();
  if (!STATUSES.includes(status as never)) throw new UserError("Choose a status.");
  await editable(id);
  await db.shipment.update({ where: { id }, data: { status: status as (typeof STATUSES)[number] } });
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
  await requireUser();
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
  await requireUser();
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
  await requireUser();
  try {
    await splitBatch(id, lineId, decimal(fd, "qty", "Quantity"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/shipments/${id}`);
  return { ok: "Batch added. Fill in its batch number and certificate." };
}

export async function deleteCertificate(id: number, documentId: number) {
  await requireUser();
  await removeCertificate(id, documentId);
  revalidatePath(`/shipments/${id}`);
}

export async function removeLine(id: number, lineId: number) {
  await requireUser();
  await editable(id);
  await db.shipmentLine.delete({ where: { id: lineId, shipmentId: id } });
  revalidatePath(`/shipments/${id}`);
}

// Charges can change after receiving: the lots and past sales are re-costed straight away.
export async function addCharge(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireUser();
  try {
    const data = {
      shipmentId: id,
      kind: required(fd, "kind", "Charge"),
      description: text(fd, "description"),
      amountEgp: decimal(fd, "amountEgp", "Amount"),
      date: optionalDate(fd, "date"),
      accountId: text(fd, "accountId") ? Number(text(fd, "accountId")) : null,
    };
    await db.$transaction(async (tx) => {
      await activeAccount(tx, data.accountId, { egpOnly: true });
      await tx.shipmentCharge.create({ data });
      await recostShipment(tx, id);
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/shipments/${id}`);
  return { ok: "Charge added." };
}

export async function removeCharge(id: number, chargeId: number) {
  await requireUser();
  await db.$transaction(async (tx) => {
    await tx.shipmentCharge.delete({ where: { id: chargeId, shipmentId: id } });
    await recostShipment(tx, id);
  });
  revalidatePath(`/shipments/${id}`);
}

export async function receiveShipment(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireUser();
  try {
    const missing = await batchesMissing(id);
    if (missing.length) {
      throw new UserError(
        `Every batch needs its batch number and test certificate before receiving. Still missing:\n${missing
          .map((m) => `${m.product} (${m.qty.toString()} ${m.unit}): ${m.batchNo && m.certificate ? "batch number and certificate" : m.batchNo ? "batch number" : "certificate"}`)
          .join("\n")}`,
      );
    }
    await receive(id, date(fd, "arrivalDate", "Arrival date"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/shipments/${id}`);
  revalidatePath("/stock");
  revalidatePath("/stock/batches");
  return { ok: "Received. The stock is now available to sell." };
}

// Documents can be added and removed at any time, even after the shipment is received.
export async function uploadDocument(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireUser();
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
  revalidatePath(`/shipments/${id}`);
  return { ok: "Document uploaded." };
}

export async function removeDocument(id: number, documentId: number) {
  await requireUser();
  await removeShipmentDocument(id, documentId);
  revalidatePath(`/shipments/${id}`);
}
