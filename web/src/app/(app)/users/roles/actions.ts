"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/components/forms";
import { fail, text } from "@/lib/actions";
import { requireAdmin } from "@/lib/auth";
import { createRole, deleteRole, updateRole, type RoleInput } from "@/lib/services/roles";

const input = (fd: FormData): RoleInput => ({
  name: String(fd.get("name") ?? ""),
  description: text(fd, "description"),
  permissions: fd.getAll("perm").map(String),
});

export async function addRole(_: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  try {
    await createRole(input(fd));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/users");
  redirect("/users/roles");
}

export async function saveRole(id: number, _: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  try {
    await updateRole(id, input(fd));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/users");
  revalidatePath("/users/roles");
  return { ok: "Saved. Everyone with this role gets the change from their next click." };
}

export async function removeRole(id: number): Promise<FormState> {
  await requireAdmin();
  try {
    await deleteRole(id);
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/users");
  redirect("/users/roles");
}
