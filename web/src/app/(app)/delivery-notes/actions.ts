"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/components/forms";
import { date, decimal, fail, optionalDate, required, text } from "@/lib/actions";
import { requireAccess } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { activityRef } from "@/lib/services/activity";
import { accessFor, can } from "@/lib/permissions";
import { UserError } from "@/lib/services/errors";
import * as svc from "@/lib/services/delivery-notes";
import { ShortError } from "@/lib/services/quotes";
import type { InvoiceKind } from "@prisma/client";

const kindOf = (fd: FormData): InvoiceKind => (fd.get("kind") === "NON_TAXED" ? "NON_TAXED" : "TAXED");

/** From the quotation page, once the customer accepts. */
export async function createDeliveryNote(quoteId: number, _: FormState, fd: FormData): Promise<FormState> {
  const user = await requireAccess("edit:delivery-notes");
  const admin = can(accessFor(user), "post-anyway");
  let id: number;
  try {
    id = (await svc.createDeliveryNote(quoteId, {
      number: text(fd, "number"),
      date: optionalDate(fd, "date") ?? undefined,
      deliverTo: text(fd, "deliverTo"),
      carrier: text(fd, "carrier"),
      notes: text(fd, "notes"),
      allowShort: admin && fd.get("short") === "on",
    })).id;
  } catch (e) {
    if (e instanceof ShortError) return fail(new UserError(`${e.message}\n${admin ? "Tick \"Confirm anyway\" to reserve what there is." : "Ask an admin to confirm it."}`));
    return fail(e);
  }
  await logActivity("Created delivery note", "deliveryNote", id, { detail: `Based on quotation ${(await activityRef("quote", quoteId)) ?? quoteId}` });
  revalidatePath("/quotes");
  revalidatePath(`/quotes/${quoteId}`);
  revalidatePath("/stock");
  redirect(`/delivery-notes/${id}`);
}

export async function updateDeliveryNote(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:delivery-notes");
  try {
    await svc.updateDeliveryNote(id, { number: fd.has("number") ? required(fd, "number", "Delivery note number") : null, date: date(fd, "date", "Delivery date"), deliverTo: text(fd, "deliverTo"), carrier: text(fd, "carrier"), notes: text(fd, "notes") });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Edited delivery note", "deliveryNote", id);
  revalidatePath(`/delivery-notes/${id}`);
  return { ok: "Saved." };
}

/** From the pop-up that asks for the number on the paper delivery note. */
export async function confirmDeliveryNote(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:delivery-notes");
  try {
    await svc.confirmDeliveryNote(id, required(fd, "number", "Delivery note number"));
  } catch (e) {
    return fail(e);
  }
  await logActivity("Confirmed delivery note", "deliveryNote", id);
  revalidatePath("/delivery-notes");
  revalidatePath(`/delivery-notes/${id}`);
  revalidatePath("/quotes");
  return { ok: "Confirmed." };
}

export async function updateLine(id: number, lineId: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:delivery-notes");
  try {
    await svc.updateDeliveryLine(id, lineId, decimal(fd, "qty", "Quantity"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/delivery-notes/${id}`);
  return { ok: "Saved." };
}

export async function removeLine(id: number, lineId: number) {
  await requireAccess("edit:delivery-notes");
  await svc.removeDeliveryLine(id, lineId);
  revalidatePath(`/delivery-notes/${id}`);
}

export async function cancelDeliveryNote(id: number): Promise<FormState> {
  await requireAccess("edit:delivery-notes");
  let n: Awaited<ReturnType<typeof svc.cancelDeliveryNote>>;
  try {
    n = await svc.cancelDeliveryNote(id);
  } catch (e) {
    return fail(e);
  }
  await logActivity(n.status === "DRAFT" ? "Deleted draft delivery note" : "Cancelled delivery note", "deliveryNote", id);
  revalidatePath(`/delivery-notes/${id}`);
  revalidatePath("/delivery-notes");
  revalidatePath(`/quotes/${n.quoteId}`);
  revalidatePath("/stock");
  // A draft is deleted, so there is no page left to show: back to its quotation.
  if (n.status === "DRAFT") redirect(`/quotes/${n.quoteId}`);
  return { ok: "Cancelled. The quotation is confirmed again, so a new delivery note can be made from it." };
}

export async function toInvoice(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:delivery-notes");
  await requireAccess("edit:invoices");
  let invoiceId: number;
  try {
    invoiceId = (await svc.deliveryNoteToInvoice(id, kindOf(fd))).id;
  } catch (e) {
    return fail(e);
  }
  await logActivity("Created invoice", "invoice", invoiceId, { detail: `Based on delivery note ${(await activityRef("deliveryNote", id)) ?? id}` });
  revalidatePath("/delivery-notes");
  revalidatePath(`/delivery-notes/${id}`);
  redirect(`/invoices/${invoiceId}`);
}
