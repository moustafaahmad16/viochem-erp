"use server";

import { revalidatePath } from "next/cache";
import type { FormState } from "@/components/forms";
import { fail } from "@/lib/actions";
import { requireAccess } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { today } from "@/lib/dates";
import { redateInvoice } from "@/lib/services/inventory";
import { sendCreditNote, sendInvoice, textToSign, type BrowserSignature, type EtaKind } from "@/lib/services/einvoice";

/** The text the e-seal signer in the browser must sign, or why the document can't be sent yet. */
const area = (kind: EtaKind) => (kind === "invoice" ? "edit:invoices" : "edit:credit-notes");

export async function etaTextToSign(kind: EtaKind, id: number): Promise<{ serialized: string; number: string } | { error: string }> {
  await requireAccess(area(kind));
  try {
    return await textToSign(kind, id);
  } catch (e) {
    return { error: fail(e)?.error ?? "Something went wrong. Please try again." };
  }
}

/** Send an invoice or credit note to ETA, with the signature made in the browser when there is one. */
export async function etaSend(kind: EtaKind, id: number, signed: BrowserSignature | null): Promise<FormState> {
  await requireAccess(area(kind));
  let status;
  try {
    status = (kind === "invoice" ? await sendInvoice(id, signed ?? undefined) : await sendCreditNote(id, signed ?? undefined)).etaStatus;
  } catch (e) {
    return fail(e);
  }
  await logActivity(kind === "invoice" ? "Sent invoice to the tax authority" : "Sent credit note to the tax authority", kind === "invoice" ? "invoice" : "creditNote", id, { detail: status === "SUBMITTED" ? null : "Refused" });
  revalidatePath(kind === "invoice" ? `/invoices/${id}` : `/credit-notes/${id}`);
  return status === "SUBMITTED" ? { ok: "Sent. The tax authority is checking it; check again in a minute." } : { error: "The tax authority refused it. The reasons are shown above." };
}

/** Move a posted invoice that ETA doesn't hold yet to today, so ETA accepts it. Its number stays. */
export async function etaRedateToday(id: number): Promise<FormState> {
  await requireAccess("edit:invoices");
  try {
    await redateInvoice(id, today());
  } catch (e) {
    return fail(e);
  }
  await logActivity("Dated invoice today", "invoice", id);
  revalidatePath(`/invoices/${id}`);
  return { ok: "Dated today." };
}
