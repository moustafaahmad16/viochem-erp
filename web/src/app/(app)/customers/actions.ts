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
  taxId: text(fd, "taxId"),
  phone: text(fd, "phone"),
  email: text(fd, "email"),
  address: text(fd, "address"),
  etaType: ["B", "P", "F"].includes(text(fd, "etaType") ?? "") ? text(fd, "etaType")! : "B",
  country: (text(fd, "country") ?? "EG").toUpperCase(),
  governate: text(fd, "governate"),
  city: text(fd, "city"),
  street: text(fd, "street"),
  buildingNo: text(fd, "buildingNo"),
  notes: text(fd, "notes"),
  paymentTermsDays: terms(fd),
  creditLimit: text(fd, "creditLimit") ? decimal(fd, "creditLimit", "Credit limit", { allowZero: true }) : null,
  openingBalance: text(fd, "openingBalance") ? decimal(fd, "openingBalance", "Opening balance", { min: -1e12, allowZero: true }) : "0",
  openingBalanceDate: optionalDate(fd, "openingBalanceDate"),
});

function terms(fd: FormData) {
  const n = Number(text(fd, "paymentTermsDays") ?? 0);
  if (!Number.isInteger(n) || n < 0 || n > 365) throw new UserError("Payment terms must be a whole number of days, 0 to 365.");
  return n;
}

/** The money fields, for a role that hides money: left as they were, since that person never saw them. */
const noMoney = (before?: { creditLimit: unknown; openingBalance: unknown; openingBalanceDate: Date | null }) =>
  ({ creditLimit: before ? before.creditLimit : null, openingBalance: before ? before.openingBalance : "0", openingBalanceDate: before ? before.openingBalanceDate : null }) as Pick<ReturnType<typeof data>, "creditLimit" | "openingBalance" | "openingBalanceDate">;

export async function createCustomer(_: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:customers");
  let id: number;
  let name: string;
  try {
    ({ id, name } = await db.customer.create({ data: (await canSeeMoney()) ? data(fd) : { ...data(fd), ...noMoney() } }));
  } catch (e) {
    return fail(e);
  }
  await logActivity("Added customer", "customer", id);
  revalidatePath("/customers");
  return { ok: "Customer added.", created: { id, label: name } };
}

export async function updateCustomer(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:customers");
  try {
    const before = await db.customer.findUniqueOrThrow({ where: { id } });
    const d = (await canSeeMoney()) ? data(fd) : { ...data(fd), ...noMoney(before) };
    await assertOpeningOpen(db, { openingBalance: before.openingBalance, date: before.openingBalanceDate, createdAt: before.createdAt }, { openingBalance: d.openingBalance, date: d.openingBalanceDate });
    await db.customer.update({ where: { id }, data: d });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Edited customer", "customer", id);
  revalidatePath(`/customers/${id}`);
  return { ok: "Saved." };
}
