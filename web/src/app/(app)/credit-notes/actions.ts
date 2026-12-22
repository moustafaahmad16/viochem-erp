"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/components/forms";
import { date, decimal, fail, int, required, text } from "@/lib/actions";
import { requireAccess } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { activityRef } from "@/lib/services/activity";
import { addCreditLine, cancelCreditNote as cancel, createCreditNote as create, deleteCreditNote, postCreditNote as post, removeCreditLine } from "@/lib/services/credits";
import { cancelCreditNoteOnEta, refreshCreditNoteStatus } from "@/lib/services/einvoice";

const refresh = (id: number) => {
  revalidatePath(`/credit-notes/${id}`);
  revalidatePath("/credit-notes");
};

export async function createCreditNote(invoiceId: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:credit-notes");
  let id: number;
  try {
    id = (await create(invoiceId, date(fd, "date", "Date"), required(fd, "reason", "Reason"))).id;
  } catch (e) {
    return fail(e);
  }
  await logActivity("Created credit note", "creditNote", id, { detail: `Against invoice ${(await activityRef("invoice", invoiceId)) ?? invoiceId}` });
  revalidatePath(`/invoices/${invoiceId}`);
  redirect(`/credit-notes/${id}`);
}

export async function addLine(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:credit-notes");
  try {
    await addCreditLine(id, {
      invoiceLineId: int(fd, "invoiceLineId", "Product"),
      qty: decimal(fd, "qty", "Quantity"),
      unitPrice: text(fd, "unitPrice") ? decimal(fd, "unitPrice", "Price") : null,
      restock: fd.get("restock") === "on",
    });
  } catch (e) {
    return fail(e);
  }
  refresh(id);
  return { ok: "Product added." };
}

export async function removeLine(id: number, lineId: number) {
  await requireAccess("edit:credit-notes");
  await removeCreditLine(id, lineId);
  refresh(id);
}

export async function postCreditNote(id: number): Promise<FormState> {
  await requireAccess("edit:credit-notes");
  try {
    await post(id);
  } catch (e) {
    return fail(e);
  }
  await logActivity("Posted credit note", "creditNote", id);
  refresh(id);
  return { ok: "Posted. Returned goods are back in stock." };
}

export async function cancelCreditNote(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:credit-notes");
  try {
    await cancelCreditNoteOnEta(id, text(fd, "reason") ?? "Cancelled by the seller");
    await cancel(id);
  } catch (e) {
    return fail(e);
  }
  await logActivity("Cancelled credit note", "creditNote", id, { detail: text(fd, "reason") });
  refresh(id);
  return { ok: "Cancelled. Returned goods have been taken out of stock again." };
}

export async function deleteDraft(id: number) {
  await requireAccess("edit:credit-notes");
  const ref = await activityRef("creditNote", id);
  await deleteCreditNote(id);
  await logActivity("Deleted draft credit note", "creditNote", id, { ref });
  redirect("/credit-notes");
}

export async function checkEta(id: number): Promise<FormState> {
  await requireAccess("edit:credit-notes");
  try {
    await refreshCreditNoteStatus(id);
  } catch (e) {
    return fail(e);
  }
  refresh(id);
  return { ok: "Updated." };
}
