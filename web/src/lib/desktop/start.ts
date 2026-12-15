import path from "node:path";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { backupNow, scheduleBackups } from "./backup";
import { recordEvent } from "@/lib/services/system-log";
import { appVersion, isCloud } from "./config";
import { scheduleInbox } from "./inbox";
import { migrateSqlite, pendingMigrations } from "./migrate";

export async function startDesktop() {
  // Readers don't wait for writers, and a write that finds the file busy waits instead of failing.
  await db.$queryRawUnsafe("PRAGMA journal_mode = WAL");
  await db.$queryRawUnsafe("PRAGMA busy_timeout = 10000");
  const dir = path.join(process.cwd(), "prisma", "sqlite", "migrations");
  const pending = await pendingMigrations(db, dir);
  // An update that changes the tables backs up first, so nothing is lost if it goes wrong.
  const fresh = !(await db.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM "_viochem_migrations" LIMIT 1`)).length;
  if (pending.length && !fresh) await backupNow();
  const applied = await migrateSqlite(db, dir);
  if (applied.length) {
    console.log(`Database updated: ${applied.join(", ")}`);
    await recordEvent("migration", `Database updated: ${applied.join(", ")}`, appVersion());
  }
  if (isCloud()) await firstCloudAdmin();
  scheduleBackups();
  scheduleInbox();
}

/**
 * Online there is no first-run page (whoever opened the address first would become admin), so the
 * first admin comes from ADMIN_EMAIL and ADMIN_PASSWORD, only while there are no users at all.
 */
async function firstCloudAdmin() {
  if (await db.user.count()) return;
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD ?? "";
  if (!email || password.length < 8) {
    console.error("No users yet: set ADMIN_EMAIL and ADMIN_PASSWORD (8 characters or more) and redeploy to create the first admin.");
    return;
  }
  await db.user.create({ data: { email, name: "Admin", role: "ADMIN", passwordHash: await bcrypt.hash(password, 10) } });
  console.log(`Created admin user ${email}`);
}
