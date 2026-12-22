"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/components/forms";
import { date, decimal, fail, int, optionalDate, text } from "@/lib/actions";
import { requireAccess } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { activityRef } from "@/lib/services/activity";
import { accessFor, can } from "@/lib/permissions";
import { UserError } from "@/lib/services/errors";
import * as svc from "@/lib/services/quotes";
import type { InvoiceKind } from "@prisma/client";

const kindOf = (fd: FormData): InvoiceKind => (fd.get("kind") === "NON_TAXED" ? "NON_TAXED" : "TAXED");

export async function createQuote(_: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:quotes");
  let id: number;
  try {
    id = (await svc.createQuote(int(fd, "customerId", "Customer"), date(fd, "date", "Quotation date"), optionalDate(fd, "validUntil"), kindOf(fd))).id;
  } catch (e) {
    return fail(e);
  }
  await logActivity("Created quotation", "quote", id);
  redirect(`/quotes/${id}`);
}

export async function updateQuote(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:quotes");
  try {
    await svc.updateQuote(id, {
      customerId: int(fd, "customerId", "Customer"),
      date: date(fd, "date", "Quotation date"),
      validUntil: optionalDate(fd, "validUntil"),
      kind: kindOf(fd),
      vatRate: fd.has("vatRate") ? decimal(fd, "vatRate", "VAT rate", { allowZero: true }) : null,
      notes: text(fd, "notes"),
    });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Edited quotation", "quote", id);
  revalidatePath(`/quotes/${id}`);
  return { ok: "Saved." };
}

export async function addLine(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:quotes");
  try {
    await svc.addQuoteLine(id, {
      itemId: int(fd, "itemId", "Product"),
      qty: decimal(fd, "qty", "Quantity"),
      unitPrice: decimal(fd, "unitPrice", "Price", { allowZero: true }),
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/quotes/${id}`);
  return { ok: "Product added." };
}

export async function updateLine(id: number, lineId: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:quotes");
  try {
    await svc.updateQuoteLine(id, lineId, { qty: decimal(fd, "qty", "Quantity"), unitPrice: decimal(fd, "unitPrice", "Price", { allowZero: true }) });
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/quotes/${id}`);
  return { ok: "Saved." };
}

/** Reserve the products. Only an admin can confirm when there isn't enough free stock. */
export async function confirmQuote(id: number, _: FormState, fd: FormData): Promise<FormState> {
  const user = await requireAccess("edit:quotes");
  const admin = can(accessFor(user), "post-anyway");
  try {
    await svc.confirmQuote(id, { allowShort: admin && fd.get("short") === "on" });
  } catch (e) {
    if (e instanceof svc.ShortError) return fail(new UserError(`${e.message}\n${admin ? "Tick \"Confirm anyway\" to reserve what there is." : "Ask an admin to confirm it."}`));
    return fail(e);
  }
  await logActivity("Confirmed quotation", "quote", id);
  revalidatePath(`/quotes/${id}`);
  revalidatePath("/stock");
  return { ok: "Confirmed. The products are reserved." };
}

export async function editQuote(id: number): Promise<FormState> {
  await requireAccess("edit:quotes");
  try {
    await svc.editQuote(id);
  } catch (e) {
    return fail(e);
  }
  await logActivity("Opened quotation for changes", "quote", id);
  revalidatePath(`/quotes/${id}`);
  revalidatePath("/stock");
  return { ok: "Open for changes. Confirm it again to reserve the products." };
}

export async function removeLine(id: number, lineId: number) {
  await requireAccess("edit:quotes");
  await svc.removeQuoteLine(id, lineId);
  revalidatePath(`/quotes/${id}`);
}

export async function declineQuote(id: number): Promise<FormState> {
  await requireAccess("edit:quotes");
  try {
    await svc.declineQuote(id);
  } catch (e) {
    return fail(e);
  }
  await logActivity("Marked quotation as declined", "quote", id);
  revalidatePath(`/quotes/${id}`);
  return { ok: "Marked as declined." };
}

export async function reopenQuote(id: number): Promise<FormState> {
  await requireAccess("edit:quotes");
  try {
    await svc.reopenQuote(id);
  } catch (e) {
    return fail(e);
  }
  await logActivity("Reopened quotation", "quote", id);
  revalidatePath(`/quotes/${id}`);
  return { ok: "Reopened." };
}

export async function deleteQuote(id: number): Promise<FormState> {
  await requireAccess("edit:quotes");
  const ref = await activityRef("quote", id);
  try {
    await svc.deleteQuote(id);
  } catch (e) {
    return fail(e);
  }
  await logActivity("Deleted quotation", "quote", id, { ref });
  redirect("/quotes");
}

export async function toInvoice(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:quotes");
  await requireAccess("edit:invoices");
  let invoiceId: number;
  try {
    invoiceId = (await svc.quoteToInvoice(id, kindOf(fd))).id;
  } catch (e) {
    return fail(e);
  }
  await logActivity("Created invoice", "invoice", invoiceId, { detail: `Based on quotation ${(await activityRef("quote", id)) ?? id}` });
  revalidatePath("/quotes");
  revalidatePath(`/quotes/${id}`);
  redirect(`/invoices/${invoiceId}`);
}
