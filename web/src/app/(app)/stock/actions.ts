"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/components/forms";
import { date, decimal, fail, int, optionalDate, text } from "@/lib/actions";
import { requireAccess, requireMoney } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { addOpeningStock, adjustLot as adjust } from "@/lib/services/inventory";

export async function createOpeningStock(_: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:stock");
  // Opening stock needs its cost, which a role that hides money can't see or give.
  await requireMoney();
  let lotId: number;
  try {
    lotId = (
      await addOpeningStock({
        itemId: int(fd, "itemId", "Product"),
        qty: decimal(fd, "qty", "Quantity"),
        unitCostEgp: decimal(fd, "unitCostEgp", "Cost", { allowZero: true }),
        date: date(fd, "date", "Date"),
        expiryDate: optionalDate(fd, "expiryDate"),
        manufactureDate: optionalDate(fd, "manufactureDate"),
        supplierBatchNo: text(fd, "supplierBatchNo"),
      })
    ).id;
  } catch (e) {
    return fail(e);
  }
  await logActivity("Added opening stock", "lot", lotId, { detail: `${decimal(fd, "qty", "Quantity")}` });
  revalidatePath("/stock");
  redirect(`/stock/batches/${lotId}`);
}

export async function adjustLot(lotId: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:batches");
  try {
    await adjust(lotId, decimal(fd, "counted", "Counted quantity", { allowZero: true }), text(fd, "note") ?? "");
  } catch (e) {
    return fail(e);
  }
  await logActivity("Corrected the stock of batch", "lot", lotId, { detail: [`Counted ${decimal(fd, "counted", "Counted quantity", { allowZero: true })}`, text(fd, "note")].filter(Boolean).join(": ") });
  revalidatePath(`/stock/batches/${lotId}`);
  return { ok: "Stock corrected." };
}
