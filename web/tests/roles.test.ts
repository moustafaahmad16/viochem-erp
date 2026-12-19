import bcrypt from "bcryptjs";
import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { ADMIN_ACCESS, ALL_PERMISSIONS, AREAS, accessFor, can, canEditPath, canOpen, parsePermissions, ruleForPath, STAFF_PERMISSIONS, type Access } from "@/lib/permissions";
import { createRole, deleteRole, roleChoice, setUserRole, updateRole } from "@/lib/services/roles";

const user = async (email: string, role: "ADMIN" | "STAFF" = "STAFF") => db.user.create({ data: { email, name: email, role, passwordHash: await bcrypt.hash("password", 4) } });
const access = (...perms: string[]): Access => ({ admin: false, perms: parsePermissions(perms.join("\n")) });

describe("permissions", () => {
  it("finds the area a page belongs to, the longest path winning", () => {
    expect(ruleForPath("/invoices")).toEqual({ area: "invoices", level: "view" });
    expect(ruleForPath("/invoices/12")).toEqual({ area: "invoices", level: "view" });
    expect(ruleForPath("/invoices/new")).toEqual({ area: "invoices", level: "edit" });
    expect(ruleForPath("/ledger/journal/4")).toEqual({ area: "journal", level: "view" });
    expect(ruleForPath("/ledger/4110")).toEqual({ area: "ledger", level: "view" });
    expect(ruleForPath("/stock/batches/3")).toEqual({ area: "batches", level: "view" });
    expect(ruleForPath("/stock/opening")).toEqual({ area: "stock", level: "edit" });
    expect(ruleForPath("/print/invoices/3")).toEqual({ area: "invoices", level: "view" });
    expect(ruleForPath("/export/receivables")).toEqual({ area: "receivables", level: "view" });
    expect(ruleForPath("/print/reports/vat")).toEqual({ area: "vat", level: "view" });
    expect(ruleForPath("/users/roles/2")).toEqual({ admin: true });
    expect(ruleForPath("/settings/eta")).toEqual({ admin: true });
    // Pages for everyone signed in.
    expect(ruleForPath("/")).toBeNull();
    expect(ruleForPath("/account")).toBeNull();
    expect(ruleForPath("/no-access")).toBeNull();
    // "/invoicesx" isn't under "/invoices".
    expect(ruleForPath("/invoicesx")).toBeNull();
  });

  it("gives edit the view that goes with it, and drops what it doesn't know", () => {
    expect(parsePermissions("edit:quotes\nnonsense\nview:nowhere\npost-anyway")).toEqual(["view:quotes", "edit:quotes", "post-anyway"]);
    const a = access("edit:quotes");
    expect(can(a, "view:quotes")).toBe(true);
    expect(can(a, "edit:invoices")).toBe(false);
    expect(canOpen(a, "/quotes/new")).toBe(true);
    expect(canOpen(a, "/invoices")).toBe(false);
    expect(canOpen(a, "/")).toBe(true);
  });

  it("lets a role look without changing", () => {
    const a = access("view:invoices");
    expect(canOpen(a, "/invoices/5")).toBe(true);
    expect(canOpen(a, "/invoices/new")).toBe(false);
    expect(canEditPath(a, "/invoices/5")).toBe(false);
  });

  it("keeps Settings and Users for admins, whatever a role holds", () => {
    const a = access(...ALL_PERMISSIONS);
    expect(canOpen(a, "/users")).toBe(false);
    expect(canOpen(a, "/settings/desktop")).toBe(false);
    expect(canOpen(a, "/admin")).toBe(false);
    expect(canOpen(ADMIN_ACCESS, "/admin")).toBe(true);
  });

  it("gives standard staff what they always had: everything but changing the books, and no special steps", () => {
    const staff = accessFor({ role: "STAFF", accessRole: null });
    expect(staff.perms).toEqual(STAFF_PERMISSIONS);
    for (const a of AREAS) expect(can(staff, `view:${a.key}`)).toBe(true);
    expect(can(staff, "edit:invoices")).toBe(true);
    expect(can(staff, "edit:journal")).toBe(false);
    expect(can(staff, "edit:ledger")).toBe(false);
    expect(can(staff, "post-anyway")).toBe(false);
    expect(can(staff, "manage-money")).toBe(false);
    // An admin ignores any role.
    expect(accessFor({ role: "ADMIN", accessRole: { permissions: "view:quotes" } }).admin).toBe(true);
  });
});

describe("roles", () => {
  it("makes, changes and deletes a role, its people going back to Staff", async () => {
    const role = await createRole({ name: "Warehouse", description: "Stock only", permissions: ["edit:stock", "view:products"] });
    expect(parsePermissions(role.permissions)).toEqual(["view:stock", "edit:stock", "view:products"]);
    await expect(createRole({ name: "warehouse", permissions: ["view:stock"] })).rejects.toThrow("already a role");
    await expect(createRole({ name: "Staff", permissions: ["view:stock"] })).rejects.toThrow("already roles");
    await expect(createRole({ name: "Empty", permissions: [] })).rejects.toThrow("at least one page");

    await updateRole(role.id, { name: "Warehouse", permissions: ["view:stock"] });
    const admin = await user("roles-admin@test", "ADMIN");
    const u = await user("roles-staff@test");
    await setUserRole(admin.id, u.id, `role:${role.id}`);
    const withRole = await db.user.findUniqueOrThrow({ where: { id: u.id }, include: { accessRole: true } });
    expect(roleChoice(withRole)).toBe(`role:${role.id}`);
    expect(accessFor(withRole).perms).toEqual(["view:stock"]);

    await deleteRole(role.id);
    const after = await db.user.findUniqueOrThrow({ where: { id: u.id }, include: { accessRole: true } });
    expect(roleChoice(after)).toBe("STAFF");
  });

  it("never leaves the system without an admin, and nobody changes their own role", async () => {
    await db.user.updateMany({ where: { role: "ADMIN" }, data: { active: false } });
    const a = await user("roles-only-admin@test", "ADMIN");
    const b = await user("roles-other@test", "ADMIN");
    await expect(setUserRole(a.id, a.id, "STAFF")).rejects.toThrow("your own role");
    await setUserRole(a.id, b.id, "STAFF");
    const c = await user("roles-third@test");
    await expect(setUserRole(c.id, a.id, "STAFF")).rejects.toThrow("only admin");
    await setUserRole(a.id, c.id, "ADMIN");
    expect((await db.user.findUniqueOrThrow({ where: { id: c.id } })).role).toBe("ADMIN");
    await expect(setUserRole(a.id, b.id, "role:999999")).rejects.toThrow("deleted");
  });
});
