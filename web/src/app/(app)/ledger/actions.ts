"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/components/forms";
import { date, decimal, fail, optionalDate, required, text } from "@/lib/actions";
import { formatDate, today } from "@/lib/dates";
import { addAsset, deleteAsset, disposeAsset } from "@/lib/services/assets";
import { setClosedThrough } from "@/lib/services/lock";
import { addAccount } from "@/lib/services/chart";
import { requireAccess } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { activityRef } from "@/lib/services/activity";
import { db } from "@/lib/db";
import { UserError } from "@/lib/services/errors";
import { createJournal, deleteJournal } from "@/lib/services/journal";
import { closeYear as lockYear } from "@/lib/services/year-end";
import { settleAccounts as settle } from "@/lib/services/settlement";
import Decimal from "decimal.js";

export async function addLedgerAccount(_: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:ledger");
  try {
    const parentId = text(fd, "parentId");
    await addAccount({ code: text(fd, "code"), name: required(fd, "name", "Name"), section: text(fd, "section"), parentId: parentId ? Number(parentId) : null });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Added ledger account", "ledgerAccount", null, { ref: text(fd, "name") });
  revalidatePath("/ledger");
  return { ok: "Account added." };
}

export async function renameLedgerAccount(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:ledger");
  try {
    await db.ledgerAccount.update({ where: { id }, data: { name: required(fd, "name", "Name"), active: fd.get("active") === "on" } });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Edited ledger account", "ledgerAccount", id);
  revalidatePath("/ledger", "layout");
  return { ok: "Saved." };
}

export async function addJournal(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireAccess("edit:journal");
  let id: number;
  try {
    const accounts = fd.getAll("account").map(String);
    const debits = fd.getAll("debit").map((v) => String(v).replace(/,/g, "").trim());
    const credits = fd.getAll("credit").map((v) => String(v).replace(/,/g, "").trim());
    const memos = fd.getAll("lineMemo").map((v) => String(v).trim() || null);
    for (const v of [...debits, ...credits]) if (v && Number.isNaN(Number(v))) throw new UserError(`"${v}" isn't a number.`);
    const lines = accounts.map((account, i) => ({ account, debit: debits[i], credit: credits[i], memo: memos[i] })).filter((l) => l.account || l.debit || l.credit);
    ({ id } = await createJournal({ date: date(fd, "date", "Date"), memo: text(fd, "memo") ?? "", createdBy: user.name, lines }));
  } catch (e) {
    return fail(e);
  }
  await logActivity("Added journal entry", "journal", id);
  revalidatePath("/ledger", "layout");
  redirect(`/ledger/journal/${id}`);
}

export async function removeJournal(id: number) {
  await requireAccess("edit:journal");
  const ref = await activityRef("journal", id);
  await deleteJournal(id);
  await logActivity("Deleted journal entry", "journal", id, { ref });
  revalidatePath("/ledger", "layout");
  redirect("/ledger/journal");
}

export async function closeBooks(_: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:ledger");
  try {
    const through = optionalDate(fd, "closedThrough");
    if (through && through >= today()) throw new UserError("Close the books only up to a day that has passed.");
    await setClosedThrough(through);
    await logActivity(through ? "Closed the books" : "Opened the books", "settings", null, { detail: through ? formatDate(through) : null });
    revalidatePath("/ledger", "layout");
    return { ok: through ? `Books closed up to ${formatDate(through)}.` : "The books are open." };
  } catch (e) {
    return fail(e);
  }
}

export async function closeYear(year: number): Promise<FormState> {
  await requireAccess("edit:ledger");
  try {
    const through = await lockYear(year);
    await logActivity("Closed the year", "settings", null, { detail: String(year) });
    revalidatePath("/ledger", "layout");
    return { ok: `Books closed up to ${formatDate(through)}.` };
  } catch (e) {
    return fail(e);
  }
}

const assetInput = (fd: FormData) => ({
  name: required(fd, "name", "Name"),
  category: text(fd, "category"),
  acquiredOn: date(fd, "acquiredOn", "Date bought"),
  // Linked to a journal entry, an empty cost means what the entry's line booked.
  cost: text(fd, "cost") || !text(fd, "journalLineId") ? decimal(fd, "cost", "Cost before VAT") : "",
  vat: text(fd, "vat") ? decimal(fd, "vat", "VAT", { allowZero: true }) : "0",
  accountId: text(fd, "accountId") ? Number(text(fd, "accountId")) : null,
  lifeMonths: Math.round(Number(decimal(fd, "lifeYears", "Useful life")) * 12),
  salvage: text(fd, "salvage") ? decimal(fd, "salvage", "Value left at the end", { allowZero: true }) : "0",
  notes: text(fd, "notes"),
  depreciateFrom: optionalDate(fd, "depreciateFrom"),
  journalLineId: text(fd, "journalLineId") ? Number(text(fd, "journalLineId")) : null,
});

export async function createAsset(_: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:assets");
  let id: number;
  try {
    ({ id } = await addAsset(assetInput(fd)));
  } catch (e) {
    return fail(e);
  }
  await logActivity("Added fixed asset", "asset", id);
  revalidatePath("/ledger", "layout");
  redirect(`/ledger/assets/${id}`);
}

export async function sellAsset(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:assets");
  try {
    await disposeAsset(id, {
      date: date(fd, "date", "Date"),
      proceeds: text(fd, "proceeds") ? decimal(fd, "proceeds", "Amount received", { allowZero: true }) : "0",
      accountId: text(fd, "accountId") ? Number(text(fd, "accountId")) : null,
    });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Sold or disposed of fixed asset", "asset", id);
  revalidatePath("/ledger", "layout");
  return { ok: "Saved." };
}

export async function removeAsset(id: number): Promise<FormState> {
  await requireAccess("edit:assets");
  const ref = await activityRef("asset", id);
  try {
    await deleteAsset(id);
  } catch (e) {
    return fail(e);
  }
  await logActivity("Deleted fixed asset", "asset", id, { ref });
  revalidatePath("/ledger", "layout");
  redirect("/ledger/assets");
}

/**
 * The one-time account settlement: each filled-in row is the account's real balance on 31 December,
 * with its side (debit or credit). Empty rows stay as they are.
 */
export async function settleAccounts(year: number, _: FormState, fd: FormData): Promise<FormState> {
  const user = await requireAccess("edit:journal");
  let id: number;
  try {
    const targets = new Map<string, Decimal>();
    for (const key of fd.getAll("key").map(String)) {
      const raw = String(fd.get(`amount_${key}`) ?? "").replace(/,/g, "").trim();
      if (!raw) continue;
      let v: Decimal;
      try {
        v = new Decimal(raw);
      } catch {
        throw new UserError(`"${raw}" isn't a number.`);
      }
      if (v.isNeg()) throw new UserError("Type the amount without a minus sign and choose debit or credit.");
      targets.set(key, fd.get(`side_${key}`) === "C" ? v.neg() : v);
    }
    if (!targets.size) throw new UserError("Type the actual balance of at least one account.");
    const entry = await settle(year, targets, user.name);
    if (!entry) return { ok: "Every account already has the balance you typed. Nothing was booked." };
    id = entry.id;
  } catch (e) {
    return fail(e);
  }
  await logActivity("Settled account balances", "journal", id);
  revalidatePath("/ledger", "layout");
  redirect(`/ledger/journal/${id}`);
}
