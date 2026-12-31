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

function itemData(fd: FormData) {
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
    casNumber,
    hsCode,
    unit: required(fd, "unit", "Unit"),
    hazardClass: text(fd, "hazardClass"),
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

/**
 * The same, from the "+ New product" window of another form (a request for quotation): the page
 * stays where it is and the new product is chosen on the line it was asked from.
 */
export async function createItemInPicker(_: FormState, fd: FormData): Promise<FormState> {
  await requireAccess("edit:products");
  let item: Awaited<ReturnType<typeof db.item.create>>;
  try {
    item = await db.item.create({ data: itemData(fd) });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Added product", "product", item.id);
  revalidatePath("/products");
  // The request pages list products and suggest the next free code: both change now.
  revalidatePath("/rfqs", "layout");
  return {
    ok: "Product added.",
    created: {
      id: item.id,
      label: item.name,
      details: { code: item.code, name: item.name, publicName: item.publicName, otherNames: item.otherNames, cas: item.casNumber, unit: item.unit },
    },
  };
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
