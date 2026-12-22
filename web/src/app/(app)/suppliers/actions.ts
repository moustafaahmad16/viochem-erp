"use server";

import { revalidatePath } from "next/cache";
import type { FormState } from "@/components/forms";
import { decimal, fail, optionalDate, required, text } from "@/lib/actions";
import { UserError } from "@/lib/services/errors";
import { canSeeMoney, requireAccess } from "@/lib/auth";
import { db } from "@/lib/db";
import { assertOpeningOpen } from "@/lib/services/lock";
import { logActivity } from "@/lib/activity";

const data = (fd: FormData) => ({
  name: required(fd, "name", "Name"),
  country: text(fd, "country"),
  currency: required(fd, "currency", "Currency").toUpperCase(),
  email: text(fd, "email"),
  phone: text(fd, "phone"),
  notes: text(fd, "notes"),
  paymentTermsDays: terms(fd),
  openingBalance: text(fd, "openingBalance") ? decimal(fd, "openingBalance", "Opening balance", { min: -1e12, allowZero: true }) : "0",
  openingBalanceDate: optionalDate(fd, "openingBalanceDate"),
  openingFxRate: text(fd, "openingFxRate") ? decimal(fd, "openingFxRate", "Opening balance rate") : null,
});

function terms(fd: FormData) {
  const n = Number(text(fd, "paymentTermsDays") ?? 0);
  if (!Number.isInteger(n) || n < 0 || n > 365) throw new UserError("Payment terms must be a whole number of days, 0 to 365.");
  return n;
}

/** The opening balance, for a role that hides money: left as it was, since that person never saw it. */
const noMoney = (before?: { openingBalance: unknown; openingBalanceDate: Date | null; openingFxRate: unknown }) =>
  ({ openingBalance: before ? before.openingBalance : "0", openingBalanceDate: before ? before.openingBalanceDate : null, openingFxRate: before ? before.openingFxRate : null }) as Pick<ReturnType<typeof data>, "openingBalance" | "openingBalanceDate" | "openingFxRate">;

export async function createSupplier(_: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:suppliers");
  let id: number;
  try {
    id = (await db.supplier.create({ data: (await canSeeMoney()) ? data(fd) : { ...data(fd), ...noMoney() } })).id;
  } catch (e) {
    return fail(e);
  }
  await logActivity("Added supplier", "supplier", id);
  revalidatePath("/suppliers");
  return { ok: "Supplier added." };
}

export async function updateSupplier(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:suppliers");
  try {
    const before = await db.supplier.findUniqueOrThrow({ where: { id } });
    const d = (await canSeeMoney()) ? data(fd) : { ...data(fd), ...noMoney(before) };
    await assertOpeningOpen(db, { openingBalance: before.openingBalance, date: before.openingBalanceDate, rate: before.openingFxRate, createdAt: before.createdAt }, { openingBalance: d.openingBalance, date: d.openingBalanceDate, rate: d.openingFxRate });
    await db.supplier.update({ where: { id }, data: d });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Edited supplier", "supplier", id);
  revalidatePath(`/suppliers/${id}`);
  return { ok: "Saved." };
}
