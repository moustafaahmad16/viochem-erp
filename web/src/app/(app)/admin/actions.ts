"use server";

import { revalidatePath } from "next/cache";
import { checkAdminPagePassword, lockAdminPage, requireAdminPage, unlockAdminPage } from "@/lib/admin-lock";
import { requireAdmin, requireUser } from "@/lib/auth";
import { db, isSqlite } from "@/lib/db";
import { backupNow } from "@/lib/desktop/backup";
import { isDesktop } from "@/lib/desktop/config";
import { UserError } from "@/lib/services/errors";
import { runSql, type SqlResult } from "@/lib/services/sql-console";
import { recordError } from "@/lib/services/system-log";
import { logActivity } from "@/lib/activity";

export type SqlState = { result?: SqlResult; error?: string; sql?: string } | undefined;

export type UnlockState = { error?: string } | undefined;

/** Opens the admin page for an hour with its password (ADMIN_PASSWORD). */
export async function unlockAdmin(_: UnlockState, fd: FormData): Promise<UnlockState> {
  const user = await requireAdmin();
  try {
    await checkAdminPagePassword(user, String(fd.get("password") ?? ""));
  } catch (e) {
    return { error: e instanceof UserError ? e.message : "Something went wrong. Please try again." };
  }
  await unlockAdminPage(user);
  revalidatePath("/admin");
}

export async function lockAdmin() {
  await requireAdmin();
  await lockAdminPage();
  revalidatePath("/admin");
}

/** Runs SQL from the admin page. Reading needs the page open; changing asks for its password again, and makes a backup first. */
export async function runQuery(_: SqlState, fd: FormData): Promise<SqlState> {
  const sql = String(fd.get("sql") ?? "");
  const write = fd.get("write") === "on";
  try {
    const user = await requireAdminPage();
    if (write) {
      try {
        await checkAdminPagePassword(user, String(fd.get("password") ?? ""));
      } catch (e) {
        // Kept in the history too, so tries at changing data without the password show up.
        await db.sqlLog.create({ data: { userId: user.id, userName: user.name, sql: sql.slice(0, 100_000), write: false, error: e instanceof Error ? e.message : String(e) } });
        throw e;
      }
    }
    // The Windows app and the online copy keep the data in one file, copied whole before any change.
    const backup = isSqlite() && isDesktop() ? async () => (await backupNow()).name : undefined;
    const result = await runSql({ sql, write, user, backup });
    if (write && result.changed !== null) await logActivity("Changed data with SQL", "data", null, { detail: `${result.changed} rows: ${sql.slice(0, 500)}` });
    if (result.changed !== null) revalidatePath("/", "layout");
    else revalidatePath("/admin");
    return { result, sql };
  } catch (e) {
    revalidatePath("/admin");
    return { error: e instanceof UserError ? e.message : "Something went wrong. Please try again.", sql };
  }
}

export async function markErrorsSeen() {
  await requireAdminPage();
  await db.errorLog.updateMany({ data: { seenAt: new Date() } });
  revalidatePath("/admin");
}

export async function deleteSeenErrors() {
  await requireAdminPage();
  const all = await db.errorLog.findMany({ select: { id: true, seenAt: true, lastAt: true } });
  const seen = all.filter((e) => e.seenAt && e.seenAt >= e.lastAt).map((e) => e.id);
  await db.errorLog.deleteMany({ where: { id: { in: seen } } });
  revalidatePath("/admin");
}

/** An error in someone's browser, sent by ErrorReporter. Only from signed-in users, and cut short. */
export async function reportBrowserError(message: string, detail: string, path: string) {
  await requireUser();
  await recordError({ source: "browser", message: String(message).slice(0, 1000), detail: String(detail).slice(0, 4000) || null, path: String(path).slice(0, 300) });
}
