import { readdirSync, statfsSync } from "node:fs";
import path from "node:path";
import { Prisma } from "@prisma/client";
import { db, isSqlite } from "@/lib/db";
import { listBackups } from "@/lib/desktop/backup";
import { isDesktop } from "@/lib/desktop/config";
import { offsiteStatus } from "@/lib/desktop/offsite";

/**
 * The admin page's Check tab: is the database whole, does it have every table and column the system
 * expects, does saving work, and are the backups recent. Each check says ok, warn or fail, and why.
 */

export type Check = { name: string; state: "ok" | "warn" | "fail"; detail: string };

const HOUR = 60 * 60 * 1000;

async function attempt(name: string, run: () => Promise<Omit<Check, "name">>): Promise<Check> {
  try {
    return { name, ...(await run()) };
  } catch (e) {
    return { name, state: "fail", detail: e instanceof Error ? e.message.split("\n").filter(Boolean).slice(-1)[0] ?? e.message : String(e) };
  }
}

/** Table name → column names, as the database has them. */
async function actualColumns(): Promise<Map<string, Set<string>>> {
  const rows = isSqlite()
    ? await db.$queryRawUnsafe<{ t: string; c: string }[]>(
        `SELECT m."name" AS t, p."name" AS c FROM sqlite_master m JOIN pragma_table_info(m."name") p WHERE m."type" = 'table'`,
      )
    : await db.$queryRawUnsafe<{ t: string; c: string }[]>(`SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = current_schema()`);
  const out = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!out.has(r.t)) out.set(r.t, new Set());
    out.get(r.t)!.add(r.c);
  }
  return out;
}

/** What the system expects: every model's table and its stored columns. */
export function expectedColumns(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const m of Prisma.dmmf.datamodel.models) {
    out.set(m.dbName ?? m.name, m.fields.filter((f) => f.kind === "scalar" || f.kind === "enum").map((f) => f.dbName ?? f.name));
  }
  return out;
}

export async function runHealthCheck(): Promise<Check[]> {
  const checks: Check[] = [];

  checks.push(
    await attempt("Database file", async () => {
      if (!isSqlite()) {
        await db.$queryRawUnsafe(`SELECT 1`);
        return { state: "ok", detail: "PostgreSQL answers." };
      }
      const rows = await db.$queryRawUnsafe<{ quick_check: string }[]>(`PRAGMA quick_check`);
      const problems = rows.map((r) => Object.values(r)[0]).filter((v) => v !== "ok");
      return problems.length ? { state: "fail", detail: `Damaged: ${problems.slice(0, 5).join("; ")}` } : { state: "ok", detail: "The file is whole, nothing damaged." };
    }),
  );

  checks.push(
    await attempt("Tables and columns", async () => {
      const actual = await actualColumns();
      const missing: string[] = [];
      let tables = 0;
      let columns = 0;
      for (const [table, cols] of expectedColumns()) {
        tables++;
        const have = actual.get(table);
        if (!have) {
          missing.push(`table ${table}`);
          continue;
        }
        for (const c of cols) {
          columns++;
          if (!have.has(c)) missing.push(`${table}.${c}`);
        }
      }
      return missing.length
        ? { state: "fail", detail: `Missing: ${missing.slice(0, 10).join(", ")}${missing.length > 10 ? ` and ${missing.length - 10} more` : ""}. Saving to these will fail.` }
        : { state: "ok", detail: `All ${tables} tables and ${columns} columns the system uses are there.` };
    }),
  );

  checks.push(
    await attempt("Database changes", async () => {
      if (isSqlite()) {
        const dir = path.join(process.cwd(), "prisma", "sqlite", "migrations");
        let all: string[];
        try {
          all = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
        } catch {
          return { state: "warn", detail: "The list of database changes isn't on this server, so it can't be compared." };
        }
        const done = new Set((await db.$queryRawUnsafe<{ name: string }[]>(`SELECT "name" FROM "_viochem_migrations"`)).map((r) => r.name));
        const pending = all.filter((n) => !done.has(n)).sort();
        return pending.length ? { state: "fail", detail: `Not applied yet: ${pending.join(", ")}. Restart the server to apply them.` } : { state: "ok", detail: `All ${all.length} applied.` };
      }
      const [r] = await db.$queryRawUnsafe<{ failed: bigint; total: bigint }[]>(
        `SELECT COUNT(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL) AS failed, COUNT(*) AS total FROM "_prisma_migrations"`,
      );
      return Number(r.failed) ? { state: "fail", detail: `${r.failed} didn't finish.` } : { state: "ok", detail: `All ${Number(r.total)} applied.` };
    }),
  );

  checks.push(
    await attempt("Links between records", async () => {
      // PostgreSQL never lets a link point at nothing; a SQLite file can, if it was edited by hand.
      if (!isSqlite()) return { state: "ok", detail: "Checked by PostgreSQL on every save." };
      const rows = await db.$queryRawUnsafe<{ table: string; parent: string }[]>(`PRAGMA foreign_key_check`);
      if (!rows.length) return { state: "ok", detail: "Every record points at records that exist." };
      const by = new Map<string, number>();
      for (const r of rows) by.set(`${r.table} → ${r.parent}`, (by.get(`${r.table} → ${r.parent}`) ?? 0) + 1);
      return { state: "fail", detail: `Records pointing at something deleted: ${[...by].map(([k, n]) => `${k} (${n})`).join(", ")}` };
    }),
  );

  checks.push(
    await attempt("Saving", async () => {
      // A real save, read back, changed and removed, as any form does.
      const started = Date.now();
      const row = await db.systemEvent.create({ data: { kind: "check", message: "Save test" } });
      const back = await db.systemEvent.findUnique({ where: { id: row.id } });
      if (back?.message !== "Save test") throw new Error("A saved test row couldn't be read back.");
      await db.systemEvent.update({ where: { id: row.id }, data: { message: "Save test, changed" } });
      await db.systemEvent.delete({ where: { id: row.id } });
      return { state: "ok", detail: `Saved, read back, changed and removed a test row in ${Date.now() - started} ms.` };
    }),
  );

  checks.push(
    await attempt("Rows", async () => {
      const counts = await Promise.all([db.customer.count(), db.item.count(), db.invoice.count(), db.quote.count(), db.shipment.count(), db.user.count()]);
      const [customers, items, invoices, quotes, shipments, users] = counts;
      return { state: users ? "ok" : "warn", detail: `${customers} customers, ${items} products, ${quotes} quotations, ${invoices} invoices, ${shipments} shipments, ${users} users.` };
    }),
  );

  if (isDesktop()) {
    checks.push(
      await attempt("Last backup", async () => {
        const last = listBackups()[0];
        if (!last) return { state: "fail", detail: "No backup yet." };
        const age = Date.now() - last.at.getTime();
        return { state: age > 26 * HOUR ? "fail" : "ok", detail: `${last.name}, ${Math.round(age / HOUR)} hours ago.` };
      }),
    );
    checks.push(
      await attempt("Off-site copy", async () => {
        const s = offsiteStatus();
        if (s.state === "off") return { state: "warn", detail: "Not set up: backups are only on this server's disk." };
        if (s.error) return { state: "fail", detail: s.error };
        return { state: s.state === "ok" ? "ok" : "fail", detail: s.lastCopyAt ? `Last copy ${Math.round((Date.now() - s.lastCopyAt.getTime()) / HOUR)} hours ago.` : "No copy yet." };
      }),
    );
    checks.push(
      await attempt("Disk space", async () => {
        const s = statfsSync(process.env.VIOCHEM_DATA_DIR ?? ".");
        const free = s.bavail * s.bsize;
        const total = s.blocks * s.bsize;
        const mb = Math.round(free / 1024 / 1024);
        const share = total ? free / total : 1;
        return { state: mb < 200 || share < 0.05 ? "fail" : mb < 1000 || share < 0.15 ? "warn" : "ok", detail: `${mb.toLocaleString("en")} MB free (${Math.round(share * 100)}%).` };
      }),
    );
  }

  checks.push(
    await attempt("Errors today", async () => {
      const n = await db.errorLog.count({ where: { lastAt: { gte: new Date(Date.now() - 24 * HOUR) } } });
      return n ? { state: "warn", detail: `${n} kinds of error in the last 24 hours: see the Errors tab.` } : { state: "ok", detail: "None in the last 24 hours." };
    }),
  );

  return checks;
}
