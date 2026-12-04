"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/components/forms";
import { date, decimal, fail, optionalDate, required, text } from "@/lib/actions";
import { formatDate, today } from "@/lib/dates";
import { addAsset, deleteAsset, disposeAsset } from "@/lib/services/assets";
import { assertOpen, setClosedThrough } from "@/lib/services/lock";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { UserError } from "@/lib/services/errors";
import { SECTIONS } from "@/lib/services/gl";
import { createJournal, deleteJournal } from "@/lib/services/journal";
import type { LedgerSection } from "@prisma/client";

export async function addLedgerAccount(_: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  try {
    const code = required(fd, "code", "Code");
    if (!/^\d{4}$/.test(code)) throw new UserError("Codes are four digits, like 6230.");
    const section = required(fd, "section", "Section") as LedgerSection;
    if (!(section in SECTIONS)) throw new UserError("Choose a section.");
    await db.ledgerAccount.create({ data: { code, name: required(fd, "name", "Name"), section } });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/ledger");
  return { ok: "Account added." };
}

export async function renameLedgerAccount(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  try {
    await db.ledgerAccount.update({ where: { id }, data: { name: required(fd, "name", "Name"), active: fd.get("active") === "on" } });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/ledger", "layout");
  return { ok: "Saved." };
}

export async function addJournal(_: FormState, fd: FormData): Promise<FormState> {
  const user = await requireAdmin();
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
  revalidatePath("/ledger", "layout");
  redirect(`/ledger/journal/${id}`);
}

export async function removeJournal(id: number) {
  await requireAdmin();
  await deleteJournal(id);
  revalidatePath("/ledger", "layout");
  redirect("/ledger/journal");
}

export async function closeBooks(_: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  try {
    const through = optionalDate(fd, "closedThrough");
    if (through && through >= today()) throw new UserError("Close the books only up to a day that has passed.");
    await setClosedThrough(through);
    revalidatePath("/ledger", "layout");
    return { ok: through ? `Books closed up to ${formatDate(through)}.` : "The books are open." };
  } catch (e) {
    return fail(e);
  }
}

export async function addRevaluation(_: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  try {
    const day = date(fd, "date", "Date");
    const currency = required(fd, "currency", "Currency").toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency) || currency === "EGP") throw new UserError("Choose a foreign currency.");
    const rate = decimal(fd, "rate", "Exchange rate");
    await assertOpen(db, day);
    if (await db.fxRevaluation.findUnique({ where: { date_currency: { date: day, currency } } })) throw new UserError(`${currency} is already valued on ${formatDate(day)}. Remove that one first.`);
    await db.fxRevaluation.create({ data: { date: day, currency, rate } });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/ledger", "layout");
  return { ok: "Saved. The difference is booked as an exchange gain or loss on that day." };
}

export async function removeRevaluation(id: number): Promise<FormState> {
  await requireAdmin();
  try {
    const r = await db.fxRevaluation.findUnique({ where: { id } });
    if (r) {
      await assertOpen(db, r.date);
      await db.fxRevaluation.delete({ where: { id } });
    }
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/ledger", "layout");
  return { ok: "Removed." };
}

const assetInput = (fd: FormData) => ({
  name: required(fd, "name", "Name"),
  category: text(fd, "category"),
  acquiredOn: date(fd, "acquiredOn", "Date bought"),
  cost: decimal(fd, "cost", "Cost before VAT"),
  vat: text(fd, "vat") ? decimal(fd, "vat", "VAT", { allowZero: true }) : "0",
  accountId: text(fd, "accountId") ? Number(text(fd, "accountId")) : null,
  lifeMonths: Math.round(Number(decimal(fd, "lifeYears", "Useful life")) * 12),
  salvage: text(fd, "salvage") ? decimal(fd, "salvage", "Value left at the end", { allowZero: true }) : "0",
  notes: text(fd, "notes"),
});

export async function createAsset(_: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  let id: number;
  try {
    ({ id } = await addAsset(assetInput(fd)));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/ledger", "layout");
  redirect(`/ledger/assets/${id}`);
}

export async function sellAsset(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  try {
    await disposeAsset(id, {
      date: date(fd, "date", "Date"),
      proceeds: text(fd, "proceeds") ? decimal(fd, "proceeds", "Amount received", { allowZero: true }) : "0",
      accountId: text(fd, "accountId") ? Number(text(fd, "accountId")) : null,
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/ledger", "layout");
  return { ok: "Saved." };
}

export async function removeAsset(id: number): Promise<FormState> {
  await requireAdmin();
  try {
    await deleteAsset(id);
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/ledger", "layout");
  redirect("/ledger/assets");
}
