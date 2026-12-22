"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/components/forms";
import { fail, text } from "@/lib/actions";
import { requireAdmin } from "@/lib/auth";
import { createRole, deleteRole, updateRole, type RoleInput } from "@/lib/services/roles";
import { logActivity } from "@/lib/activity";
import { activityRef } from "@/lib/services/activity";

const input = (fd: FormData): RoleInput => ({
  name: String(fd.get("name") ?? ""),
  description: text(fd, "description"),
  permissions: fd.getAll("perm").map(String),
});

export async function addRole(_: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  let id: number;
  try {
    id = (await createRole(input(fd))).id;
  } catch (e) {
    return fail(e);
  }
  await logActivity("Added role", "role", id);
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
  await logActivity("Changed role permissions", "role", id);
  revalidatePath("/users");
  revalidatePath("/users/roles");
  return { ok: "Saved. Everyone with this role gets the change from their next click." };
}

export async function removeRole(id: number): Promise<FormState> {
  await requireAdmin();
  const ref = await activityRef("role", id);
  try {
    await deleteRole(id);
  } catch (e) {
    return fail(e);
  }
  await logActivity("Deleted role", "role", id, { ref });
  revalidatePath("/users");
  redirect("/users/roles");
}
