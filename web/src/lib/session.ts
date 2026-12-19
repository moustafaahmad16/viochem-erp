import { jwtVerify } from "jose";

/** The user id in a session cookie, or null when the cookie is missing, forged or out of date. Used by auth.ts and the proxy. */
export async function sessionUserId(token: string | undefined): Promise<number | null> {
  const s = process.env.SESSION_SECRET;
  if (!token || !s || s.length < 32) return null;
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(s));
    const uid = Number(payload.uid);
    return Number.isInteger(uid) ? uid : null;
  } catch {
    return null;
  }
}
