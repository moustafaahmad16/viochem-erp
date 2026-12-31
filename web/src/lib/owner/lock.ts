import "server-only";
import { timingSafeEqual } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { cookies } from "next/headers";
import { isDesktop } from "@/lib/desktop/config";
import { UserError } from "@/lib/services/errors";
import { recordError } from "@/lib/services/system-log";

/**
 * The owner page (/owner) creates new companies. It exists only on a system whose server has
 * OWNER_PASSWORD set (12 characters or more), which is the owner's own and never a company's:
 * VIOCHEM's and every copy the page makes go without it, so to them /owner is a page that isn't there.
 * It opens with that password alone, for an hour on that browser, and slows down after 5 wrong tries.
 */

const COOKIE = "viochem_owner";
const HOUR = 60 * 60;

export const ownerPageEnabled = () => !isDesktop() && (process.env.OWNER_PASSWORD ?? "").length >= 12;

/** What the owner page still needs to make online copies, by variable name. */
export function missingOwnerSettings(): string[] {
  return ["OWNER_DATABASE_URL", "VERCEL_TOKEN"].filter((k) => !process.env[k]);
}

function key() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET must be set to at least 32 characters");
  return new TextEncoder().encode(`owner-page:${s}`);
}

let tries: number[] = [];
const WINDOW = 15 * 60 * 1000;

export async function unlockOwnerPage(password: string) {
  if (!ownerPageEnabled()) throw new UserError("Something went wrong. Please try again.");
  const now = Date.now();
  tries = tries.filter((t) => now - t < WINDOW);
  if (tries.length >= 5) throw new UserError("Too many wrong passwords. Try again in 15 minutes.");
  const a = Buffer.from(password);
  const b = Buffer.from(process.env.OWNER_PASSWORD!);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    tries.push(now);
    await recordError({ source: "server", message: "Wrong owner page password", path: "/owner" });
    throw new UserError("That password isn't right.");
  }
  tries = [];
  const token = await new SignJWT({ owner: true }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime(`${HOUR}s`).sign(key());
  (await cookies()).set(COOKIE, token, { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", maxAge: HOUR, path: "/owner" });
}

export async function lockOwnerPage() {
  (await cookies()).delete({ name: COOKIE, path: "/owner" });
}

/** True while the owner page was opened with its password in the last hour, on this browser. */
export async function ownerPageOpen(): Promise<boolean> {
  if (!ownerPageEnabled()) return false;
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return false;
  try {
    return (await jwtVerify(token, key())).payload.owner === true;
  } catch {
    return false;
  }
}

/** For every owner action: the page must be there and open. */
export async function requireOwner() {
  if (!(await ownerPageOpen())) throw new UserError("Open the owner page with its password first.");
}
