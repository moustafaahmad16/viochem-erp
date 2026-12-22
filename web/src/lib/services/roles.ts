import { db } from "@/lib/db";
import { parsePermissions } from "@/lib/permissions";
import { UserError } from "@/lib/services/errors";

// Custom roles (Users → Roles) and who has which. What a role allows is in src/lib/permissions.ts.

export type RoleInput = { name: string; description?: string | null; permissions: string[] };

function clean(input: RoleInput) {
  const name = input.name.trim();
  if (!name) throw new UserError("Name is required.");
  if (["admin", "staff"].includes(name.toLowerCase())) throw new UserError("Admin and Staff are already roles. Choose another name.");
  const permissions = parsePermissions(input.permissions.join("\n"));
  if (!permissions.some((p) => p.startsWith("view:"))) throw new UserError("Tick at least one page this role can open.");
  return { name, description: input.description?.trim() || null, permissions: permissions.join("\n") };
}

async function nameFree(name: string, id?: number) {
  // Compared here, not by the database, so "Sales" and "sales" count as the same on PostgreSQL and SQLite alike.
  const all = await db.accessRole.findMany({ select: { id: true, name: true } });
  if (all.some((r) => r.id !== id && r.name.toLocaleLowerCase() === name.toLocaleLowerCase())) throw new UserError("There is already a role with that name.");
}

export async function createRole(input: RoleInput) {
  const data = clean(input);
  await nameFree(data.name);
  return db.accessRole.create({ data });
}

export async function updateRole(id: number, input: RoleInput) {
  const data = clean(input);
  await nameFree(data.name, id);
  return db.accessRole.update({ where: { id }, data });
}

/** Deletes a role. Its people go back to standard Staff, so nobody is left without a role. */
export async function deleteRole(id: number) {
  await db.$transaction([db.user.updateMany({ where: { accessRoleId: id }, data: { accessRoleId: null } }), db.accessRole.delete({ where: { id } })]);
}

/**
 * Gives a user a role: "ADMIN", "STAFF" (standard staff) or "role:<id>" (a custom role).
 * Nobody changes their own role, and the last active admin stays an admin, so the system is never left without one.
 */
export async function setUserRole(byUserId: number, userId: number, choice: string) {
  if (byUserId === userId) throw new UserError("You can't change your own role. Ask another admin.");
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  const custom = /^role:(\d+)$/.exec(choice);
  if (choice !== "ADMIN" && choice !== "STAFF" && !custom) throw new UserError("Choose a role.");
  if (custom && !(await db.accessRole.findUnique({ where: { id: Number(custom[1]) } }))) throw new UserError("That role was deleted. Choose another one.");
  if (user.role === "ADMIN" && choice !== "ADMIN") {
    const admins = await db.user.count({ where: { role: "ADMIN", active: true } });
    if (admins <= 1 && user.active) throw new UserError("This is the only admin. Make someone else an admin first.");
  }
  return db.user.update({
    where: { id: userId },
    data: choice === "ADMIN" ? { role: "ADMIN", accessRoleId: null } : { role: "STAFF", accessRoleId: custom ? Number(custom[1]) : null },
  });
}

/** The choices for a role list: Staff, Admin, then the custom roles by name. */
export async function roleChoices() {
  const roles = await db.accessRole.findMany({ orderBy: { name: "asc" } });
  return [
    { value: "STAFF", label: "Staff" },
    { value: "ADMIN", label: "Admin" },
    ...roles.map((r) => ({ value: `role:${r.id}`, label: r.name })),
  ];
}

/** A user's current choice in a role list. */
export const roleChoice = (u: { role: string; accessRoleId: number | null }) => (u.role === "ADMIN" ? "ADMIN" : u.accessRoleId ? `role:${u.accessRoleId}` : "STAFF");
