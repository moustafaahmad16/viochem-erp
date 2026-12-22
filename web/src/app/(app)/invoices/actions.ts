"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/components/forms";
import { date, decimal, fail, int, optionalDate, text } from "@/lib/actions";
import { requireAccess } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { accessFor, can } from "@/lib/permissions";
import { db } from "@/lib/db";
import { invoiceTotals, WHT_RATE } from "@/lib/costing";
import { creditCheck } from "@/lib/services/credit";
import { formatDate } from "@/lib/dates";
import { batchName, isExpired } from "@/lib/services/batches";
import { UserError } from "@/lib/services/errors";
import { cancelOnEta, poNumber, refreshStatus, setEtaDetails } from "@/lib/services/einvoice";
import { draftNumber } from "@/lib/services/invoice-numbers";
import { cancelInvoice as cancel, createInvoice as create, postInvoice as post, stockOnDateProblems, uniqueInvoiceNumber } from "@/lib/services/inventory";
import { shortages } from "@/lib/services/reservations";
import { releaseDeliveryNote } from "@/lib/services/delivery-notes";
import type { InvoiceKind } from "@prisma/client";

const kindOf = (fd: FormData): InvoiceKind => (fd.get("kind") === "NON_TAXED" ? "NON_TAXED" : "TAXED");

async function draft(id: number) {
  const inv = await db.invoice.findUniqueOrThrow({ where: { id } });
  if (inv.status !== "DRAFT") throw new UserError("Only draft invoices can be changed.");
  return inv;
}

export async function createInvoice(_: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:invoices");
  let id: number;
  try {
    id = (await create(int(fd, "customerId", "Customer"), date(fd, "date", "Invoice date"), { number: text(fd, "number"), deliveryNoteNo: text(fd, "deliveryNoteNo"), whtRate: fd.get("wht") ? WHT_RATE : 0, kind: kindOf(fd) })).id;
  } catch (e) {
    return fail(e);
  }
  await logActivity("Created invoice", "invoice", id);
  redirect(`/invoices/${id}`);
}

export async function updateInvoice(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:invoices");
  try {
    await draft(id);
    // Left empty, the invoice is numbered when it is posted.
    const number = text(fd, "number") ?? draftNumber(id);
    await uniqueInvoiceNumber(db, number, id);
    const kind = kindOf(fd);
    await db.invoice.update({
      where: { id },
      data: {
        number,
        kind,
        deliveryNoteNo: text(fd, "deliveryNoteNo"),
        customerId: int(fd, "customerId", "Customer"),
        date: date(fd, "date", "Invoice date"),
        supplyDate: optionalDate(fd, "supplyDate"),
        customerPoNo: poNumber(text(fd, "customerPoNo")),
        // Non-taxed invoices carry no VAT or withholding tax.
        // Switching a non-taxed draft to taxed brings back the usual 14%.
        vatRate: kind === "NON_TAXED" ? 0 : fd.has("vatRate") ? decimal(fd, "vatRate", "VAT rate", { allowZero: true }) : "14",
        whtRate: kind === "TAXED" && fd.get("wht") ? WHT_RATE : 0,
        notes: text(fd, "notes"),
      },
    });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Edited invoice", "invoice", id);
  revalidatePath(`/invoices/${id}`);
  return { ok: "Saved." };
}

export async function addLine(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:invoices");
  try {
    await draft(id);
    const itemId = int(fd, "itemId", "Product");
    const lotValue = text(fd, "lotId");
    const lotId = lotValue ? Number(lotValue) : null;
    if (lotId) {
      const lot = await db.lot.findUnique({ where: { id: lotId } });
      if (!lot || lot.itemId !== itemId) throw new UserError("That batch is for a different product.");
      const inv = await db.invoice.findUniqueOrThrow({ where: { id } });
      if (isExpired(lot, inv.date)) throw new UserError(`Batch ${batchName(lot)} expired on ${formatDate(lot.expiryDate)}, so it can't be sold.`);
    }
    await db.invoiceLine.create({
      data: { invoiceId: id, itemId, lotId, qty: decimal(fd, "qty", "Quantity"), unitPrice: decimal(fd, "unitPrice", "Price", { allowZero: true }) },
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/invoices/${id}`);
  return { ok: "Product added." };
}

export async function updateLine(id: number, lineId: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:invoices");
  try {
    await draft(id);
    await db.invoiceLine.update({ where: { id: lineId, invoiceId: id }, data: { qty: decimal(fd, "qty", "Quantity"), unitPrice: decimal(fd, "unitPrice", "Price", { allowZero: true }) } });
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/invoices/${id}`);
  return { ok: "Saved." };
}

export async function removeLine(id: number, lineId: number) {
  await requireAccess("edit:invoices");
  await draft(id);
  await db.invoiceLine.delete({ where: { id: lineId, invoiceId: id } });
  revalidatePath(`/invoices/${id}`);
}

export async function postInvoice(id: number, _: FormState, fd: FormData): Promise<FormState> {
  const user = await requireAccess("edit:invoices");
  const anyway = can(accessFor(user), "post-anyway");
  try {
    const inv = await db.invoice.findUniqueOrThrow({ where: { id }, include: { lines: { include: { item: true } } } });
    // Stock that wasn't in yet on the invoice's date can't be sold on it, not even by an admin.
    const missing = await stockOnDateProblems(inv.lines, inv.date);
    if (missing.length) throw new UserError(missing.map((m) => m.message).join("\n"));
    // Stock held for other customers (confirmed quotations, other drafts) isn't free to sell.
    const short = await shortages(inv.lines, { invoiceId: id }, inv.date);
    if (short.length && !(anyway && fd.get("overReserved") === "on")) {
      throw new UserError(`${short.join("\n")}\n${anyway ? "Tick \"Post anyway\" to post it." : "Ask an admin to post it."}`);
    }
    const check = await creditCheck(inv.customerId, invoiceTotals(inv.lines, inv.vatRate.toString(), inv.whtRate.toString()).due);
    if (check.overLimit && !(anyway && fd.get("overLimit") === "on")) {
      throw new UserError(`${check.warnings[0]} ${anyway ? "Tick \"Post anyway\" to post it." : "Ask an admin to post it."}`);
    }
    await post(id);
  } catch (e) {
    return fail(e);
  }
  await logActivity("Posted invoice", "invoice", id);
  revalidatePath(`/invoices/${id}`);
  revalidatePath("/stock");
  return { ok: "Posted. The stock has been taken out." };
}

export async function cancelInvoice(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:invoices");
  try {
    await cancelOnEta(id, text(fd, "reason") ?? "Cancelled by the seller");
    await cancel(id);
  } catch (e) {
    return fail(e);
  }
  await logActivity("Cancelled invoice", "invoice", id, { detail: text(fd, "reason") });
  revalidatePath(`/invoices/${id}`);
  return { ok: "Cancelled. The stock is back in its batches." };
}

export async function deleteDraft(id: number) {
  await requireAccess("edit:invoices");
  const inv = await draft(id);
  // A delivery note it was made from can be invoiced again.
  await releaseDeliveryNote(id);
  await db.invoice.delete({ where: { id } });
  await logActivity("Deleted draft invoice", "invoice", id, { ref: inv.number });
  redirect("/invoices");
}

/** The supply date and customer purchase order number on a posted invoice not yet with the tax authority. */
export async function saveEtaDetails(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:invoices");
  try {
    await setEtaDetails(id, { supplyDate: optionalDate(fd, "supplyDate"), customerPoNo: text(fd, "customerPoNo") });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Changed the supply date of invoice", "invoice", id);
  revalidatePath(`/invoices/${id}`);
  return { ok: "Saved." };
}

export async function checkEta(id: number): Promise<FormState> {
  await requireAccess("edit:invoices");
  try {
    await refreshStatus(id);
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/invoices/${id}`);
  return { ok: "Updated." };
}
