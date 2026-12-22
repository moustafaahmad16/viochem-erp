import { Prisma } from "@prisma/client";
import { db, isSqlite } from "@/lib/db";
import { UserError } from "./errors";

/**
 * The admin page's SQL screen. Reading is the default: every statement runs in a transaction that is
 * always rolled back (and on PostgreSQL is also read-only), so nothing can change by accident.
 * Changes need "Allow changes" and the admin's password (checked by the page), and a backup of the
 * whole database is made just before. Every run is written to SqlLog, which this screen can't change, and neither can it change the ActivityLog.
 */

export const MAX_ROWS = 1000;
const MAX_STATEMENTS = 20;
const MAX_LENGTH = 100_000;

/** Splits a script into statements at ";", leaving alone a ";" inside quotes or comments. */
export function splitStatements(sql: string): string[] {
  const out: string[] = [];
  let cur = "";
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === "'" || c === '"' || c === "`") {
      // A quote doubled inside is part of the text.
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === c) {
          if (sql[j + 1] === c) j += 2;
          else break;
        } else j++;
      }
      cur += sql.slice(i, j + 1);
      i = j + 1;
    } else if (c === "-" && next === "-") {
      const end = sql.indexOf("\n", i);
      const stop = end === -1 ? sql.length : end;
      cur += sql.slice(i, stop);
      i = stop;
    } else if (c === "/" && next === "*") {
      const end = sql.indexOf("*/", i + 2);
      const stop = end === -1 ? sql.length : end + 2;
      cur += sql.slice(i, stop);
      i = stop;
    } else if (c === "$" && /^\$\w*\$/.test(sql.slice(i))) {
      // PostgreSQL's $$ ... $$ (or $tag$ ... $tag$) text.
      const tag = sql.slice(i).match(/^\$\w*\$/)![0];
      const end = sql.indexOf(tag, i + tag.length);
      const stop = end === -1 ? sql.length : end + tag.length;
      cur += sql.slice(i, stop);
      i = stop;
    } else if (c === ";") {
      out.push(cur);
      cur = "";
      i++;
    } else {
      cur += c;
      i++;
    }
  }
  out.push(cur);
  return out.filter((s) => stripComments(s).trim());
}

/** The statement without its comments or quoted text, upper-cased: for looking at its words safely. */
function words(stmt: string): string {
  return stripComments(stmt)
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, "''")
    .toUpperCase();
}

function stripComments(s: string): string {
  return s.replace(/--[^\n]*/g, " ").replace(/\/\*[\s\S]*?\*\//g, " ");
}

// PRAGMAs that only look at the file. Any other can change how the database behaves for everyone.
const READ_PRAGMAS = new Set([
  "TABLE_INFO", "TABLE_XINFO", "TABLE_LIST", "INDEX_LIST", "INDEX_INFO", "INDEX_XINFO", "FOREIGN_KEY_LIST", "FOREIGN_KEY_CHECK",
  "INTEGRITY_CHECK", "QUICK_CHECK", "PAGE_COUNT", "PAGE_SIZE", "FREELIST_COUNT", "USER_VERSION", "SCHEMA_VERSION", "JOURNAL_MODE",
  "DATABASE_LIST", "COMPILE_OPTIONS", "COLLATION_LIST", "FUNCTION_LIST",
]);

/** Why this statement may never run from here, or null. */
export function refusal(stmt: string): string | null {
  const w = words(stmt);
  if (/\b(ATTACH|DETACH|VACUUM|COPY|LOAD_EXTENSION|PG_READ_FILE|PG_READ_BINARY_FILE|PG_LS_DIR|PG_STAT_FILE|LO_IMPORT|LO_EXPORT|DBLINK\w*|PG_TERMINATE_BACKEND|PG_CANCEL_BACKEND)\b/.test(w)) {
    return "That command reaches files or connections outside the database, so it can't run from here.";
  }
  const pragma = w.trim().match(/^PRAGMA\s+(?:\w+\.)?(\w+)\s*(=|\()?/);
  if (pragma) {
    const [, name, arg] = pragma;
    if (!READ_PRAGMAS.has(name) || (arg === "=") || (arg === "(" && !/^(TABLE_|INDEX_|FOREIGN_KEY_|INTEGRITY_|QUICK_)/.test(name))) {
      return "Only PRAGMAs that look at the database can run from here, not ones that change its settings.";
    }
  }
  if (/^\s*(SET|RESET|BEGIN|COMMIT|ROLLBACK|END|SAVEPOINT|RELEASE|START\s+TRANSACTION|LISTEN|NOTIFY|DO|CALL)\b/.test(w)) {
    return "Each run is already one transaction; transaction and session commands can't run from here.";
  }
  if (/\bSQLLOG\b/.test(w) && !readsOnly(stmt)) return "The SQL history can't be changed from here.";
  if (/\bACTIVITYLOG\b/.test(w) && !readsOnly(stmt)) return "The activity log can't be changed from here.";
  return null;
}

/** True when the statement only reads (SELECT, WITH … SELECT, EXPLAIN, VALUES, a reading PRAGMA). */
export function readsOnly(stmt: string): boolean {
  const w = words(stmt).trim();
  // EXPLAIN ANALYZE runs the statement it explains, so it reads only if that statement does.
  if (/^(WITH|EXPLAIN)\b/.test(w)) return !/\b(INSERT|UPDATE|DELETE|REPLACE|MERGE|CREATE|DROP|ALTER|TRUNCATE)\b/.test(w);
  return /^(SELECT|VALUES|PRAGMA|SHOW|TABLE)\b/.test(w) && !/\bINTO\b/.test(w.replace(/^PRAGMA.*/, ""));
}

export type Cell = string | number | boolean | null;
export type SqlResult = {
  columns: string[];
  rows: Cell[][];
  /** Rows the last statement returned, even past MAX_ROWS. */
  rowCount: number;
  /** Rows changed, when changes were allowed. */
  changed: number | null;
  statements: number;
  ms: number;
  backup: string | null;
};

/** A value as the screen shows it. */
export function cell(v: unknown): Cell {
  if (v === null || v === undefined) return null;
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "number" || typeof v === "boolean" || typeof v === "string") return v;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? String(v) : v.toISOString();
  if (v instanceof Uint8Array) return `<${v.byteLength} bytes>`;
  if (Prisma.Decimal.isDecimal(v)) return (v as Prisma.Decimal).toString();
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

/** The database's own words for what went wrong, without Prisma's wrapping. */
export function sqlMessage(e: unknown): string {
  if (e instanceof UserError) return e.message;
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    const meta = e.meta as { message?: string; code?: string } | undefined;
    if (meta?.message) return meta.message;
  }
  const m = e instanceof Error ? e.message : String(e);
  const raw = m.match(/Raw query failed\. Code: `[^`]*`\. Message: `([\s\S]*)`/);
  return (raw?.[1] ?? m).trim().slice(0, 2000);
}

class Rollback extends Error {
  constructor(readonly result: { last: Record<string, unknown>[] | null; changed: number }) {
    super("rollback");
  }
}

/**
 * Runs the statements and writes the run to the SQL history.
 * `backup` is called before any change and returns the backup's name; without it changes are refused.
 */
export async function runSql({ sql, write, user, backup }: { sql: string; write: boolean; user: { id: number; name: string }; backup?: () => Promise<string> }): Promise<SqlResult> {
  const started = Date.now();
  let backupName: string | null = null;
  let result: SqlResult | null = null;
  let error: string | null = null;
  try {
    if (sql.length > MAX_LENGTH) throw new UserError("That is too long to run from here.");
    const list = splitStatements(sql);
    if (!list.length) throw new UserError("Type a query to run.");
    if (list.length > MAX_STATEMENTS) throw new UserError(`Run at most ${MAX_STATEMENTS} statements at a time.`);
    for (const s of list) {
      const why = refusal(s);
      if (why) throw new UserError(why);
    }
    const changes = list.some((s) => !readsOnly(s));
    if (changes && !write) throw new UserError("This would change data. Tick Allow changes and enter your password to run it.");
    if (write && changes) {
      if (!backup) throw new UserError("Changes can only be made where a backup can be taken first: online and in the Windows app.");
      backupName = await backup();
    }

    let out: { last: Record<string, unknown>[] | null; changed: number };
    const run = async (tx: Prisma.TransactionClient) => {
      if (!isSqlite()) {
        if (!write) await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
        await tx.$executeRawUnsafe("SET LOCAL statement_timeout = 30000");
      }
      let last: Record<string, unknown>[] | null = null;
      let changed = 0;
      for (const s of list) {
        if (readsOnly(s)) {
          last = await tx.$queryRawUnsafe<Record<string, unknown>[]>(s);
        } else {
          changed += await tx.$executeRawUnsafe(s);
          last = null;
        }
      }
      return { last, changed };
    };
    if (write) {
      out = await db.$transaction(run, { timeout: 60_000, maxWait: 30_000 });
    } else {
      // Always undone, whatever the statement did.
      try {
        await db.$transaction(async (tx) => {
          throw new Rollback(await run(tx));
        }, { timeout: 60_000, maxWait: 30_000 });
        throw new Error("unreachable");
      } catch (e) {
        if (!(e instanceof Rollback)) throw e;
        out = e.result;
      }
    }

    const rows = out.last ?? [];
    const columns = rows.length ? Object.keys(rows[0]) : [];
    result = {
      columns,
      rows: rows.slice(0, MAX_ROWS).map((r) => columns.map((c) => cell(r[c]))),
      rowCount: rows.length,
      changed: changes ? out.changed : null,
      statements: list.length,
      ms: Date.now() - started,
      backup: backupName,
    };
    return result;
  } catch (e) {
    error = sqlMessage(e);
    throw new UserError(error);
  } finally {
    // After the transaction: online there is one database connection, and it was busy until now.
    await db.sqlLog
      .create({
        data: {
          userId: user.id,
          userName: user.name,
          sql: sql.slice(0, MAX_LENGTH),
          write: write && Boolean(backupName),
          rows: result ? (result.changed ?? result.rowCount) : null,
          ms: Date.now() - started,
          error,
          backup: backupName,
        },
      })
      .catch((e) => process.stderr.write(`Couldn't write the SQL history: ${e}\n`));
  }
}

/** The tables, with how many rows each has, for the list beside the editor. */
export async function listTables(): Promise<{ name: string; rows: number }[]> {
  const names = isSqlite()
    ? await db.$queryRawUnsafe<{ name: string }[]>(`SELECT "name" FROM sqlite_master WHERE "type" = 'table' AND "name" NOT LIKE 'sqlite_%' ORDER BY "name"`)
    : await db.$queryRawUnsafe<{ name: string }[]>(`SELECT tablename AS "name" FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`);
  if (!names.length) return [];
  const counts = await db.$queryRawUnsafe<Record<string, unknown>[]>(
    `SELECT ${names.map((n, i) => `(SELECT COUNT(*) FROM "${n.name.replace(/"/g, '""')}") AS "c${i}"`).join(", ")}`,
  );
  return names.map((n, i) => ({ name: n.name, rows: Number(counts[0]?.[`c${i}`] ?? 0) }));
}
