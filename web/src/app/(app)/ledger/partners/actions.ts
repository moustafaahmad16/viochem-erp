"use server";

import { revalidatePath } from "next/cache";
import type { FormState } from "@/components/forms";
import { date, decimal, fail, int, required, text } from "@/lib/actions";
import { requireAccess } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { getT } from "@/i18n/server";
import { UserError } from "@/lib/services/errors";
import { addInvestor, addPartner, OWNER_KINDS, recordOwnerMoney, type OwnerKind } from "@/lib/services/owners";

export async function recordPartnerMoney(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireAccess("edit:partners");
  try {
    const kind = required(fd, "kind", "What happened") as OwnerKind;
    if (!(kind in OWNER_KINDS)) throw new UserError("Choose what happened.");
    await recordOwnerMoney({
      kind,
      ledgerAccountId: text(fd, "ledgerAccountId") ? int(fd, "ledgerAccountId", "Partner") : null,
      moneyAccountId: int(fd, "moneyAccountId", "Bank or cash"),
      amount: decimal(fd, "amount", "Amount"),
      date: date(fd, "date", "Date"),
      note: text(fd, "note"),
      createdBy: user.name,
    });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Recorded partner money", "settings", null, { detail: `${OWNER_KINDS[required(fd, "kind", "What happened") as OwnerKind].label}: ${decimal(fd, "amount", "Amount")}` });
  revalidatePath("/ledger", "layout");
  revalidatePath("/accounts", "layout");
  return { ok: "Saved." };
}

export async function createPartner(_: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:partners");
  try {
    // The accounts are named in the language the form was filled in, as typed names usually are.
    const t = await getT();
    await addPartner(required(fd, "name", "Name"), { capital: (name) => t("Capital - {name}", { name }), current: (name) => t("Current account - {name}", { name }) });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Added partner", "settings", null, { ref: text(fd, "name") });
  revalidatePath("/ledger", "layout");
  return { ok: "Partner added." };
}

export async function createInvestor(_: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:partners");
  try {
    await addInvestor(required(fd, "name", "Name"));
  } catch (e) {
    return fail(e);
  }
  await logActivity("Added investor", "settings", null, { ref: text(fd, "name") });
  revalidatePath("/ledger", "layout");
  return { ok: "Investor added." };
}
