/**
 * Makes the preview's data folder, the way the Windows app keeps one: a SQLite file brought up to
 * date with the app's own migrations, the users, and settings with two sales reps, the online inbox
 * and an off-site backup folder, so those screens show as they do once set up. prisma/demo.ts then
 * adds a year of made-up trading. Run with VIOCHEM_DATA_DIR and DATABASE_URL set (see preview/build.sh).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { db } from "@/lib/db";
import bcrypt from "bcryptjs";
import { migrateSqlite } from "@/lib/desktop/migrate";

const dir = process.env.VIOCHEM_DATA_DIR ?? "";
if (!dir || !process.env.DATABASE_URL?.includes("demo")) throw new Error("Set VIOCHEM_DATA_DIR, and DATABASE_URL to a file whose name contains 'demo'.");

async function main() {
  await migrateSqlite(db, path.join(process.cwd(), "prisma/sqlite/migrations"));
  if (!(await db.user.count())) {
    await db.user.create({ data: { email: "admin@viochem.demo", name: "Admin", role: "ADMIN", passwordHash: await bcrypt.hash(crypto.randomUUID(), 10) } });
    await db.user.create({ data: { email: "sales@viochem.demo", name: "Sara (sales)", role: "STAFF", passwordHash: await bcrypt.hash(crypto.randomUUID(), 10) } });
  }

  const offsite = path.join(dir, "Google Drive", "VIOCHEM Backups");
  mkdirSync(offsite, { recursive: true });
  const now = new Date().toISOString();
  writeFileSync(
    path.join(dir, "desktop.json"),
    JSON.stringify({
      backupDir: path.join(dir, "Backups"),
      keepBackups: 30,
      offsiteDir: offsite,
      eta: { environment: "preprod", clientId: "", clientSecret: "" },
      inbox: {
        url: "https://viochem-inbox.demo.workers.dev",
        key: "demo-key-not-a-real-one",
        reps: [
          { id: 1, name: "Karim", code: "demo-karim", active: true },
          { id: 2, name: "Mona", code: "demo-mona", active: true },
        ],
      },
    }, null, 2),
  );
  writeFileSync(path.join(dir, "inbox.json"), JSON.stringify({ lastCheckAt: now, lastOkAt: now, lastError: null, received: 1, lastReceivedAt: now }, null, 2));
}

main().finally(() => db.$disconnect());
