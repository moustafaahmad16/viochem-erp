"use server";

import { revalidatePath } from "next/cache";
import type { FormState } from "@/components/forms";
import { date, decimal, fail, required, text } from "@/lib/actions";
import { logActivity } from "@/lib/activity";
import { requireAccess } from "@/lib/auth";
import { money } from "@/lib/format";
import { activityRef } from "@/lib/services/activity";
import * as offsets from "@/lib/services/offsets";

/** Link this customer to the supplier record of the same company, or unlink them when none is chosen. */
export async function linkSupplier(customerId: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:customers");
  const v = text(fd, "supplierId");
  try {
    await offsets.linkSupplier(customerId, v ? Number(v) : null);
  } catch (e) {
    return fail(e);
  }
  await logActivity(v ? "Linked customer to supplier" : "Unlinked customer from supplier", "customer", customerId, { detail: v ? await activityRef("supplier", Number(v)) : null });
  revalidatePath("/", "layout");
  return { ok: v ? "Linked." : "Unlinked." };
}

/** Set part of what the customer owes against what is owed to them as a supplier. Only ever by hand. */
export async function recordOffset(customerId: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:receivables");
  await requireAccess("edit:payables");
  let o;
  try {
    const currency = required(fd, "currency", "Currency");
    o = await offsets.recordOffset(customerId, {
      date: date(fd, "date", "Date"),
      currency,
      amount: decimal(fd, "amount", "Amount"),
      fxRate: currency === "EGP" ? "1" : decimal(fd, "fxRate", "Exchange rate"),
      notes: text(fd, "notes"),
    });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Recorded offset", "offset", o.id, { ref: o.number, detail: `${o.currency} ${money(o.amount)} · ${(await activityRef("customer", customerId)) ?? ""}` });
  revalidatePath("/", "layout");
  return { ok: `Saved as ${o.number}: EGP ${money(o.amountEgp)} offset.` };
}

export async function deleteOffset(id: number): Promise<FormState> {
  await requireAccess("manage-money");
  const ref = await activityRef("offset", id);
  try {
    await offsets.deleteOffset(id);
  } catch (e) {
    return fail(e);
  }
  await logActivity("Deleted offset", "offset", id, { ref });
  revalidatePath("/", "layout");
  return { ok: "Deleted." };
}

/** The same link made from the supplier's page: the customer record of the same company. */
export async function linkCustomer(supplierId: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:customers");
  const v = text(fd, "customerId");
  if (!v) return { error: "Choose a customer." };
  try {
    await offsets.linkSupplier(Number(v), supplierId);
  } catch (e) {
    return fail(e);
  }
  await logActivity("Linked customer to supplier", "customer", Number(v), { detail: await activityRef("supplier", supplierId) });
  revalidatePath("/", "layout");
  return { ok: "Linked." };
}
