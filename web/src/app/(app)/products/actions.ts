"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/components/forms";
import { decimal, fail, required, text } from "@/lib/actions";
import { requireAccess } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { firstInvalid, isValidCas, isValidHsCode, normalizeCasList, normalizeHsList } from "@/lib/chemistry";
import { db } from "@/lib/db";
import { cleanPublicName, joinNames } from "@/lib/names";
import { UserError } from "@/lib/services/errors";
import { productHistory } from "@/lib/services/product";
import { toMoveRows } from "@/components/movements-table";

/**
 * What the product form sent. A detail the industry template leaves off the form isn't sent at all,
 * and is then left as it is rather than emptied.
 */
function itemData(fd: FormData) {
  const sent = (key: string) => fd.has(key);
  // Several are allowed, separated by commas; the first is the main one.
  const typed = text(fd, "casNumber");
  const casNumber = typed && (normalizeCasList(typed) || null);
  const badCas = casNumber && firstInvalid(casNumber, isValidCas);
  if (badCas) throw new UserError(`CAS number ${badCas} isn't valid. Check the digits.`);
  const typedHs = text(fd, "hsCode");
  const hsCode = typedHs && (normalizeHsList(typedHs) || null);
  const badHs = hsCode && firstInvalid(hsCode, isValidHsCode);
  if (badHs) throw new UserError(`HS code ${badHs} isn't valid. It should be 4 to 12 digits, like 2905.22.00.`);
  const name = required(fd, "name", "Name");
  return {
    code: required(fd, "code", "Code").toUpperCase(),
    name,
    publicName: cleanPublicName(text(fd, "publicName")),
    otherNames: joinNames(text(fd, "otherNames"), name),
    ...(sent("casNumber") ? { casNumber } : {}),
    hsCode,
    unit: required(fd, "unit", "Unit"),
    ...(sent("hazardClass") ? { hazardClass: text(fd, "hazardClass") } : {}),
    ...(sent("brand") ? { brand: text(fd, "brand") } : {}),
    ...(sent("modelNo") ? { modelNo: text(fd, "modelNo") } : {}),
    ...(sent("specs") ? { specs: text(fd, "specs") } : {}),
    notes: text(fd, "notes"),
    etaItemCode: text(fd, "etaItemCode"),
    etaItemType: text(fd, "etaItemType") === "GS1" ? "GS1" : "EGS",
    minQty: text(fd, "minQty") ? decimal(fd, "minQty", "Alert level", { allowZero: true }) : null,
  };
}

export async function createItem(_: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:products");
  let id: number;
  try {
    id = (await db.item.create({ data: itemData(fd) })).id;
  } catch (e) {
    return fail(e);
  }
  await logActivity("Added product", "product", id);
  revalidatePath("/products");
  redirect(`/products/${id}`);
}

export async function updateItem(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:products");
  try {
    await db.item.update({ where: { id }, data: { ...itemData(fd), active: fd.get("active") === "on" } });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Edited product", "product", id);
  revalidatePath(`/products/${id}`);
  return { ok: "Saved." };
}

/** A product's movements, for the pop-up on a quotation. */
export async function productMoves(itemId: number) {
  await requireAccess("view:products");
  const item = await db.item.findUnique({ where: { id: itemId }, select: { id: true, name: true, code: true, unit: true } });
  if (!item) return null;
  return { item, rows: toMoveRows(await productHistory(itemId)) };
}
