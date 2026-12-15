"use server";

import { revalidatePath } from "next/cache";
import { checkPassword, requireAdmin, requireUser } from "@/lib/auth";
import { db, isSqlite } from "@/lib/db";
import { backupNow } from "@/lib/desktop/backup";
import { isDesktop } from "@/lib/desktop/config";
import { UserError } from "@/lib/services/errors";
import { runSql, type SqlResult } from "@/lib/services/sql-console";
import { recordError } from "@/lib/services/system-log";

export type SqlState = { result?: SqlResult; error?: string; sql?: string } | undefined;

/** Runs SQL from the admin page. Reading needs an admin; changing also needs their password, and makes a backup first. */
export async function runQuery(_: SqlState, fd: FormData): Promise<SqlState> {
  const user = await requireAdmin();
  const sql = String(fd.get("sql") ?? "");
  const write = fd.get("write") === "on";
  try {
    if (write && !(await checkPassword(user, String(fd.get("password") ?? "")))) {
      // Kept in the history too, so tries at changing data without the password show up.
      await db.sqlLog.create({ data: { userId: user.id, userName: user.name, sql: sql.slice(0, 100_000), write: false, error: "That password isn't right." } });
      throw new UserError("That password isn't right.");
    }
    // The Windows app and the online copy keep the data in one file, copied whole before any change.
    const backup = isSqlite() && isDesktop() ? async () => (await backupNow()).name : undefined;
    const result = await runSql({ sql, write, user, backup });
    if (result.changed !== null) revalidatePath("/", "layout");
    else revalidatePath("/admin");
    return { result, sql };
  } catch (e) {
    revalidatePath("/admin");
    return { error: e instanceof UserError ? e.message : "Something went wrong. Please try again.", sql };
  }
}

export async function markErrorsSeen() {
  await requireAdmin();
  await db.errorLog.updateMany({ data: { seenAt: new Date() } });
  revalidatePath("/admin");
}

export async function deleteSeenErrors() {
  await requireAdmin();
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
