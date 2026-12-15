import "server-only";
import { timingSafeEqual } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { cookies } from "next/headers";
import { checkPassword, requireAdmin } from "@/lib/auth";
import { UserError } from "@/lib/services/errors";
import { recordError } from "@/lib/services/system-log";

/**
 * The admin page has a password of its own: ADMIN_PASSWORD, from the server's variables (Railway,
 * Vercel). Being an admin isn't enough to open it, so a stolen admin sign-in can't reach the SQL screen.
 * Where ADMIN_PASSWORD isn't set (the Windows app), the admin's own password opens it instead.
 * Once opened it stays open for an hour on that browser, for that user only.
 */

const COOKIE = "viochem_admin";
const HOUR = 60 * 60;

/** True when the page's password comes from ADMIN_PASSWORD rather than the admin's own. */
export const usesAdminPassword = () => Boolean(process.env.ADMIN_PASSWORD);

function key() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET must be set to at least 32 characters");
  return new TextEncoder().encode(`admin-page:${s}`);
}

function same(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// Wrong tries per user in the last quarter of an hour; after 5, the page waits before trying again.
const tries = new Map<number, number[]>();
const WINDOW = 15 * 60 * 1000;

/** Checks the admin page's password. Wrong tries are counted, slowed down after 5, and kept in the error list. */
export async function checkAdminPagePassword(user: { id: number; name: string; passwordHash: string }, password: string): Promise<void> {
  const now = Date.now();
  const recent = (tries.get(user.id) ?? []).filter((t) => now - t < WINDOW);
  if (recent.length >= 5) throw new UserError("Too many wrong passwords. Try again in 15 minutes.");
  const env = process.env.ADMIN_PASSWORD;
  const ok = env ? same(password, env) : await checkPassword(user, password);
  if (ok) {
    tries.delete(user.id);
    return;
  }
  tries.set(user.id, [...recent, now]);
  await recordError({ source: "server", message: `Wrong admin page password (${user.name})`, path: "/admin" });
  throw new UserError("That password isn't right.");
}

export async function unlockAdminPage(user: { id: number }) {
  const token = await new SignJWT({ uid: user.id }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime(`${HOUR}s`).sign(key());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production" && (!process.env.VIOCHEM_DATA_DIR || Boolean(process.env.VIOCHEM_CLOUD)),
    maxAge: HOUR,
    path: "/",
  });
}

export async function lockAdminPage() {
  (await cookies()).delete(COOKIE);
}

/** True while this user opened the admin page with its password in the last hour. */
export async function adminPageOpen(user: { id: number }): Promise<boolean> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return false;
  try {
    const { payload } = await jwtVerify(token, key());
    return Number(payload.uid) === user.id;
  } catch {
    return false;
  }
}

/** An admin who has opened the admin page with its password. For every action on that page. */
export async function requireAdminPage() {
  const user = await requireAdmin();
  if (!(await adminPageOpen(user))) throw new UserError("Enter the admin page password first.");
  return user;
}
