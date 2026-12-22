"use server";

import { revalidatePath } from "next/cache";
import type { FormState } from "@/components/forms";
import { date, decimal, fail, required, text } from "@/lib/actions";
import { requireAccess } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { activityRef } from "@/lib/services/activity";
import { money } from "@/lib/format";
import * as banking from "@/lib/services/banking";
import { recordExpense } from "@/lib/services/banking";

export async function addExpense(_: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:expenses");
  let e;
  try {
    e = await recordExpense({
      date: date(fd, "date", "Date"),
      category: required(fd, "category", "Category"),
      description: text(fd, "description"),
      payee: text(fd, "payee"),
      amount: decimal(fd, "amount", "Amount"),
      vat: text(fd, "vat") ? decimal(fd, "vat", "VAT", { allowZero: true }) : "0",
      wht: text(fd, "wht") ? decimal(fd, "wht", "Tax kept back", { allowZero: true }) : "0",
      accountId: text(fd, "accountId") ? Number(text(fd, "accountId")) : null,
      reference: text(fd, "reference"),
    });
  } catch (err) {
    return fail(err);
  }
  await logActivity("Recorded expense", "expense", e.id, { ref: e.number, detail: `EGP ${money(e.amount)}` });
  revalidatePath("/", "layout");
  return { ok: `Saved as ${e.number}: EGP ${money(e.amount)}.` };
}

export async function deleteExpense(id: number): Promise<FormState> {
  await requireAccess("manage-money");
  const ref = await activityRef("expense", id);
  try {
    await banking.deleteExpense(id);
  } catch (e) {
    return fail(e);
  }
  await logActivity("Deleted expense", "expense", id, { ref });
  revalidatePath("/", "layout");
  return { ok: "Deleted." };
}
