"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/components/forms";
import { date, decimal, fail, optionalDate, text } from "@/lib/actions";
import { formatDate, today } from "@/lib/dates";
import { requireAccess } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { activityRef } from "@/lib/services/activity";
import { readReply } from "@/lib/rfq/sheet";
import { UserError } from "@/lib/services/errors";
import * as rfqs from "@/lib/services/rfq";

const path = (id: number) => `/rfqs/${id}`;
const MAX_BYTES = 5 * 1024 * 1024;

function refresh(id: number) {
  revalidatePath(path(id));
  revalidatePath("/rfqs");
}

async function run(id: number, fn: () => Promise<unknown>, ok: string, action?: string): Promise<FormState> {
  await requireAccess("edit:rfqs");
  try {
    await fn();
  } catch (e) {
    return fail(e);
  }
  if (action) await logActivity(action, "rfq", id);
  refresh(id);
  return { ok };
}


/** The product rows of the form: item_0/qty_0, item_1/qty_1… Empty rows are skipped. */
function productRows(fd: FormData) {
  const lines: { itemId: number; qty: string }[] = [];
  for (let i = 0; fd.has(`item_${i}`); i++) {
    const item = text(fd, `item_${i}`);
    const qty = text(fd, `qty_${i}`)?.replace(/,/g, "");
    if (!item && !qty) continue;
    if (!item) throw new UserError("Choose the product on every line, or remove the empty line.");
    if (!qty || !(Number(qty) > 0)) throw new UserError("Enter a quantity for every product.");
    if (lines.some((l) => l.itemId === Number(item))) throw new UserError("A product is listed twice. Put the total quantity on one line.");
    lines.push({ itemId: Number(item), qty });
  }
  return lines;
}

/** Start a request with its products, dated today. */
export async function createRfq(_: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:rfqs");
  let id: number;
  try {
    const lines = productRows(fd);
    if (!lines.length) throw new UserError("Add at least one product.");
    id = (await rfqs.createRfq({ date: today(), replyBy: optionalDate(fd, "replyBy"), neededBy: optionalDate(fd, "neededBy"), currency: text(fd, "currency"), incoterm: text(fd, "incoterm"), notes: text(fd, "notes"), lines })).id;
  } catch (e) {
    return fail(e);
  }
  await logActivity("Created RFQ", "rfq", id);
  revalidatePath("/rfqs");
  redirect(path(id));
}

export async function saveLines(id: number, _: FormState, fd: FormData): Promise<FormState> {
  return run(id, async () => rfqs.saveLines(id, productRows(fd)), "Saved.");
}

export async function updateRfq(id: number, _: FormState, fd: FormData): Promise<FormState> {
  return run(id, () => rfqs.updateRfq(id, { date: date(fd, "date", "Date"), replyBy: optionalDate(fd, "replyBy"), neededBy: optionalDate(fd, "neededBy"), currency: text(fd, "currency"), incoterm: text(fd, "incoterm"), notes: text(fd, "notes") }), "Saved.", "Edited RFQ");
}





export async function removeSupplier(id: number, supplierId: number) {
  await requireAccess("edit:rfqs");
  await rfqs.removeSupplier(id, supplierId);
  refresh(id);
}

export async function uploadReply(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:rfqs");
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose an Excel file first." };
  if (file.size > MAX_BYTES) return { error: "That file is over 5 MB. Split it into smaller files." };
  let done: { supplier: string; priced: number; swapped: Date[] };
  try {
    const chosen = text(fd, "supplierId");
    const reply = await readReply(await file.arrayBuffer());
    done = await rfqs.loadReply(id, chosen ? Number(chosen) : null, reply);
  } catch (e) {
    if (e instanceof Error && /couldn't be opened|took too long to read|isn't a VIOCHEM|is missing from the sheet/.test(e.message)) return { error: e.message };
    return fail(e);
  }
  await logActivity("Loaded a supplier's prices into RFQ", "rfq", id, { detail: done.supplier });
  refresh(id);
  const swapped = done.swapped.length ? ` Read "valid until" as ${[...new Set(done.swapped.map(formatDate))].join(", ")}: the dates on the sheet were before this request, so day and month were swapped.` : "";
  return { ok: `Loaded ${done.priced} prices from ${done.supplier}.${swapped}` };
}



export async function setRate(id: number, currency: string, _: FormState, fd: FormData): Promise<FormState> {
  return run(id, () => rfqs.setRate(id, currency, decimal(fd, "rate", "Exchange rate")), "Rate saved.", "Set an exchange rate on RFQ");
}

export async function chooseQuote(id: number, quoteId: number) {
  await requireAccess("edit:rfqs");
  await rfqs.chooseQuote(id, quoteId);
  refresh(id);
}




/** Confirm the reviewed orders: the suggested offers, or the ones chosen by hand, one purchase order per supplier. */
export async function orderSuggested(id: number): Promise<FormState> {
  await requireAccess("edit:rfqs");
  try {
    await rfqs.orderSuggested(id);
  } catch (e) {
    return fail(e);
  }
  await logActivity("Made purchase orders from RFQ", "rfq", id);
  refresh(id);
  revalidatePath("/purchase-orders");
  redirect(path(id));
}

export async function cancelRfq(id: number): Promise<FormState> {
  return run(id, () => rfqs.cancelRfq(id), "Cancelled.", "Cancelled RFQ");
}

export async function reopenRfq(id: number): Promise<FormState> {
  return run(id, () => rfqs.reopenRfq(id), "Reopened.", "Reopened RFQ");
}

export async function deleteRfq(id: number): Promise<FormState> {
  await requireAccess("edit:rfqs");
  const ref = await activityRef("rfq", id);
  try {
    await rfqs.deleteRfq(id);
  } catch (e) {
    return fail(e);
  }
  await logActivity("Deleted RFQ", "rfq", id, { ref });
  revalidatePath("/rfqs");
  redirect("/rfqs");
}
