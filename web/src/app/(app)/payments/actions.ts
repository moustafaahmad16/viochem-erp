"use server";

import type { PaymentMethod } from "@prisma/client";
import { revalidatePath } from "next/cache";
import type { FormState } from "@/components/forms";
import { date, decimal, fail, required, text } from "@/lib/actions";
import { requireAccess } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { activityRef } from "@/lib/services/activity";
import { money } from "@/lib/format";
import * as payments from "@/lib/services/payments";
import { recordCustomerPayment, recordSupplierPayment } from "@/lib/services/payments";

const optionalId = (fd: FormData, name: string) => {
  const v = text(fd, name);
  return v ? Number(v) : null;
};

const common = (fd: FormData, { allowZero = false } = {}) => ({
  date: date(fd, "date", "Date"),
  amount: allowZero && !text(fd, "amount") ? "0" : decimal(fd, "amount", "Amount", { allowZero }),
  method: required(fd, "method", "Paid by") as PaymentMethod,
  reference: text(fd, "reference"),
  notes: text(fd, "notes"),
  accountId: optionalId(fd, "accountId"),
});

export async function receivePayment(customerId: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:receivables");
  let p;
  try {
    p = await recordCustomerPayment(customerId, {
      ...common(fd, { allowZero: true }),
      wht: text(fd, "wht") ? decimal(fd, "wht", "Tax deducted", { allowZero: true }) : "0",
      writeOff: text(fd, "writeOff") ? decimal(fd, "writeOff", "Written off", { allowZero: true, min: -Infinity }) : "0",
      invoiceId: optionalId(fd, "invoiceId"),
    });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Recorded payment received", "customerPayment", p.id, { ref: p.number, detail: `EGP ${money(p.amount)} · ${(await activityRef("customer", customerId)) ?? ""}` });
  revalidatePath("/", "layout");
  return { ok: `Saved as ${p.number}: EGP ${money(p.amount)} received.` };
}

export async function paySupplier(supplierId: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:payables");
  let p;
  try {
    const currency = required(fd, "currency", "Currency");
    p = await recordSupplierPayment(supplierId, {
      ...common(fd),
      currency,
      fxRate: currency === "EGP" ? "1" : decimal(fd, "fxRate", "Exchange rate"),
      shipmentId: optionalId(fd, "shipmentId"),
      wht: text(fd, "wht") ? decimal(fd, "wht", "Tax kept back", { allowZero: true }) : "0",
    });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Recorded payment to supplier", "supplierPayment", p.id, { ref: p.number, detail: `${p.currency} ${money(p.amount)} · ${(await activityRef("supplier", supplierId)) ?? ""}` });
  revalidatePath("/", "layout");
  return { ok: `Saved as ${p.number}: ${p.currency} ${money(p.amount)} paid.` };
}

export async function deleteCustomerPayment(id: number): Promise<FormState> {
  await requireAccess("manage-money");
  const ref = await activityRef("customerPayment", id);
  try {
    await payments.deleteCustomerPayment(id);
  } catch (e) {
    return fail(e);
  }
  await logActivity("Deleted payment received", "customerPayment", id, { ref });
  revalidatePath("/", "layout");
  return { ok: "Deleted." };
}

export async function deleteSupplierPayment(id: number): Promise<FormState> {
  await requireAccess("manage-money");
  const ref = await activityRef("supplierPayment", id);
  try {
    await payments.deleteSupplierPayment(id);
  } catch (e) {
    return fail(e);
  }
  await logActivity("Deleted payment to supplier", "supplierPayment", id, { ref });
  revalidatePath("/", "layout");
  return { ok: "Deleted." };
}
