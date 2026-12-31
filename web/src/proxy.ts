import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { accessFor, canOpen, needsMoney, ruleForPath } from "@/lib/permissions";
import { sessionUserId } from "@/lib/session";

// Sends visitors without a session cookie to the login page, and keeps people out of the pages their
// role doesn't open (Users → Roles), so a link or a typed address shows "No access" instead.
// Every page and action still verifies the session itself, and every action that changes something checks
// the permission too (requireAccess), since an action can be called from any page.
export async function proxy(request: NextRequest) {
  const token = request.cookies.get("viochem_session")?.value;
  if (!token) return NextResponse.redirect(new URL("/login", request.url));

  const path = request.nextUrl.pathname;
  if (!ruleForPath(path) && !needsMoney(path)) return;
  const uid = await sessionUserId(token);
  // Not a valid session: the page itself sends them to the login page.
  if (uid === null) return;
  const user = await db.user.findUnique({ where: { id: uid }, include: { accessRole: true } });
  if (!user?.active || canOpen(accessFor(user), path)) return;

  // An action posted from a page this person can't open.
  if (request.method !== "GET" && request.method !== "HEAD") return new NextResponse("You don't have permission to do this.", { status: 403 });
  return NextResponse.rewrite(new URL("/no-access", request.url));
}

export const config = {
  matcher: ["/((?!login|reset-password|_next|favicon.ico|icon|apple-icon|logo.png|company-logo|owner|api/health).*)"],
};
