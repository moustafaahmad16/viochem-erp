import "server-only";
import bcrypt from "bcryptjs";
import { SignJWT } from "jose";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db } from "@/lib/db";
import { accessFor, can, seesMoney, type Access } from "@/lib/permissions";
import { UserError } from "@/lib/services/errors";
import { sessionUserId } from "@/lib/session";

export const SESSION_COOKIE = "viochem_session";
const WEEK = 60 * 60 * 24 * 7;

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET must be set to at least 32 characters");
  return new TextEncoder().encode(s);
}

export const hashPassword = (password: string) => bcrypt.hash(password, 10);

/** True when the password is this user's own. */
export const checkPassword = (user: { passwordHash: string }, password: string) => bcrypt.compare(password, user.passwordHash);

export async function signIn(email: string, password: string): Promise<boolean> {
  const user = await db.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (!user || !user.active || !(await bcrypt.compare(password, user.passwordHash))) return false;
  const token = await new SignJWT({ uid: user.id })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${WEEK}s`)
    .sign(secret());
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    // The Windows app is opened over plain http on the office network, where a secure cookie would never be sent.
    // Online (VIOCHEM_CLOUD) it is always https, so the cookie is secure there.
    secure: process.env.NODE_ENV === "production" && (!process.env.VIOCHEM_DATA_DIR || Boolean(process.env.VIOCHEM_CLOUD)),
    maxAge: WEEK,
    path: "/",
  });
  return true;
}

export async function signOut() {
  (await cookies()).delete(SESSION_COOKIE);
}

/** The signed-in user, or null. Checked against the database so a deactivated user is locked out at once. */
export const currentUser = cache(async () => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const uid = await sessionUserId(token);
  if (uid === null) return null;
  const user = await db.user.findUnique({ where: { id: uid }, include: { accessRole: true } });
  return user?.active ? user : null;
});

/** What the signed-in user may open and change. Nothing at all when nobody is signed in. */
export const currentAccess = cache(async (): Promise<Access> => {
  const user = await currentUser();
  return user ? accessFor(user) : { admin: false, perms: [] };
});

/**
 * True when the signed-in user may see amounts of money. A role with "Hide all money" gets false: pages leave
 * prices, costs, totals and balances out of what they send, and actions keep the money fields as they were.
 */
export const canSeeMoney = cache(async () => seesMoney(await currentAccess()));

/** Refuses a step that needs amounts of money (a price, a cost, an exchange rate) when the signed-in user's role hides money. */
export async function requireMoney() {
  if (!(await canSeeMoney())) throw new UserError("You don't have permission to do this. Ask an admin to change your role.");
}

/** True when the signed-in user holds the permission (see src/lib/permissions.ts). */
export const allowed = async (perm: string) => can(await currentAccess(), perm);

/**
 * The signed-in user, when they hold the permission: "edit:invoices" to change invoices, say.
 * Every action that changes something checks this, whatever page it was called from.
 */
export async function requireAccess(perm: string) {
  const user = await requireUser();
  if (!can(accessFor(user), perm)) throw new UserError("You don't have permission to do this. Ask an admin to change your role.");
  return user;
}

export async function requireUser() {
  const user = await currentUser();
  if (!user) redirect("/login");
  return user;
}

export async function requireAdmin() {
  const user = await requireUser();
  if (user.role !== "ADMIN") throw new Error("Only an admin can do this.");
  return user;
}
