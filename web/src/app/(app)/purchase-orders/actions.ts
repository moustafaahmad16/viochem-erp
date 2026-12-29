"use server";

import Decimal from "decimal.js";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/components/forms";
import { date, decimal, fail, int, optionalDate, required, text } from "@/lib/actions";
import { requireAccess } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { activityRef } from "@/lib/services/activity";
import { UserError } from "@/lib/services/errors";
import * as orders from "@/lib/services/orders";

const path = (id: number) => `/purchase-orders/${id}`;

function refresh(id: number) {
  revalidatePath(path(id));
  revalidatePath("/purchase-orders");
}

export async function createOrder(_: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:purchase-orders");
  let id: number;
  try {
    id = (
      await orders.createOrder({
        supplierId: int(fd, "supplierId", "Supplier"),
        date: date(fd, "date", "Order date"),
        expectedDate: optionalDate(fd, "expectedDate"),
        currency: text(fd, "currency"),
        notes: text(fd, "notes"),
      })
    ).id;
  } catch (e) {
    return fail(e);
  }
  await logActivity("Created purchase order", "purchaseOrder", id);
  revalidatePath("/purchase-orders");
  redirect(path(id));
}

export async function updateOrder(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:purchase-orders");
  try {
    await orders.updateOrder(id, {
      supplierId: int(fd, "supplierId", "Supplier"),
      date: date(fd, "date", "Order date"),
      expectedDate: optionalDate(fd, "expectedDate"),
      currency: required(fd, "currency", "Currency"),
      notes: text(fd, "notes"),
    });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Edited purchase order", "purchaseOrder", id);
  refresh(id);
  return { ok: "Saved." };
}

export async function addLine(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:purchase-orders");
  try {
    await orders.addOrderLine(id, {
      itemId: int(fd, "itemId", "Product"),
      qty: decimal(fd, "qty", "Quantity"),
      unitPrice: decimal(fd, "unitPrice", "Price", { allowZero: true }),
    });
  } catch (e) {
    return fail(e);
  }
  refresh(id);
  return { ok: "Product added." };
}

export async function updateLine(id: number, lineId: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:purchase-orders");
  try {
    await orders.updateOrderLine(id, lineId, {
      qty: decimal(fd, "qty", "Quantity"),
      unitPrice: decimal(fd, "unitPrice", "Price", { allowZero: true }),
    });
  } catch (e) {
    return fail(e);
  }
  refresh(id);
  return { ok: "Saved." };
}

export async function removeLine(id: number, lineId: number) {
  await requireAccess("edit:purchase-orders");
  await orders.removeOrderLine(id, lineId);
  refresh(id);
}

export async function shipFromOrder(id: number, lineIds: number[], _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:purchase-orders");
  await requireAccess("edit:shipments");
  let shipmentId: number;
  try {
    const lines = lineIds.map((lineId) => {
      const raw = (text(fd, `qty_${lineId}`) ?? "0").replace(/,/g, "");
      let qty: Decimal;
      try {
        qty = new Decimal(raw);
      } catch {
        throw new UserError("Quantity must be a number.");
      }
      return { orderLineId: lineId, qty };
    });
    shipmentId = (
      await orders.shipFromOrder(id, {
        local: text(fd, "local") === "1",
        vatRate: text(fd, "vatRate"),
        fxRate: text(fd, "local") === "1" ? "1" : decimal(fd, "fxRate", "Exchange rate"),
        orderDate: date(fd, "orderDate", "Order date"),
        etd: optionalDate(fd, "etd"),
        eta: optionalDate(fd, "eta"),
        supplierInvoiceNo: text(fd, "supplierInvoiceNo"),
        paymentTerms: text(fd, "paymentTerms"),
        dueDate: optionalDate(fd, "dueDate"),
        lines,
      })
    ).id;
  } catch (e) {
    return fail(e);
  }
  const local = text(fd, "local") === "1";
  await logActivity(local ? "Created local purchase" : "Created shipment", "shipment", shipmentId, { detail: `Based on purchase order ${(await activityRef("purchaseOrder", id)) ?? id}` });
  refresh(id);
  revalidatePath(local ? "/local-purchases" : "/shipments");
  redirect(`/shipments/${shipmentId}`);
}

async function run(id: number, fn: (id: number) => Promise<unknown>, ok: string, action: string): Promise<FormState> {
  await requireAccess("edit:purchase-orders");
  try {
    await fn(id);
  } catch (e) {
    return fail(e);
  }
  await logActivity(action, "purchaseOrder", id);
  refresh(id);
  return { ok };
}

export async function closeOrder(id: number): Promise<FormState> {
  return run(id, orders.closeOrder, "Closed. Nothing more is expected on this order.", "Closed purchase order");
}

export async function reopenOrder(id: number): Promise<FormState> {
  return run(id, orders.reopenOrder, "Reopened.", "Reopened purchase order");
}

export async function cancelOrder(id: number): Promise<FormState> {
  return run(id, orders.cancelOrder, "Cancelled.", "Cancelled purchase order");
}

export async function deleteOrder(id: number): Promise<FormState> {
  await requireAccess("edit:purchase-orders");
  const ref = await activityRef("purchaseOrder", id);
  try {
    await orders.deleteOrder(id);
  } catch (e) {
    return fail(e);
  }
  await logActivity("Deleted purchase order", "purchaseOrder", id, { ref });
  revalidatePath("/purchase-orders");
  redirect("/purchase-orders");
}
