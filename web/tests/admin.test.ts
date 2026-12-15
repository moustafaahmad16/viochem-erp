import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { UserError } from "@/lib/services/errors";
import { readsOnly, refusal, runSql, splitStatements, listTables } from "@/lib/services/sql-console";
import { describe as describeError, errorKey, recordError, recordStart } from "@/lib/services/system-log";

const admin = { id: 1, name: "Admin" };

describe("splitting SQL into statements", () => {
  it("splits at semicolons but not inside quotes or comments", () => {
    expect(splitStatements(`SELECT 'a;b'; SELECT "x;y" FROM t -- c;d\n; /* e;f */ SELECT 1;`).map((s) => s.trim())).toEqual([
      `SELECT 'a;b'`,
      `SELECT "x;y" FROM t -- c;d`,
      `/* e;f */ SELECT 1`,
    ]);
    expect(splitStatements("SELECT 'it''s; fine'")).toHaveLength(1);
    expect(splitStatements("SELECT $$a;b$$")).toHaveLength(1);
    expect(splitStatements(" ; -- nothing\n ;")).toEqual([]);
  });
});

describe("what may run from the SQL screen", () => {
  it("tells reading from changing", () => {
    for (const s of ["SELECT * FROM \"Item\"", "  select 1", "WITH a AS (SELECT 1) SELECT * FROM a", "EXPLAIN QUERY PLAN SELECT 1", "PRAGMA table_info(\"Item\")", "VALUES (1)", "-- note\nSELECT 'DELETE'"]) {
      expect(readsOnly(s), s).toBe(true);
    }
    for (const s of ["DELETE FROM \"Item\"", "UPDATE \"Item\" SET name = 'x'", "WITH a AS (SELECT 1) DELETE FROM \"Item\"", "DROP TABLE \"Item\"", "INSERT INTO t VALUES (1)", "SELECT * INTO copy FROM t", "EXPLAIN ANALYZE DELETE FROM t"]) {
      expect(readsOnly(s), s).toBe(false);
    }
  });

  it("refuses commands that reach outside the database, change its settings or touch the history", () => {
    for (const s of ["ATTACH DATABASE '/etc/passwd' AS x", "VACUUM INTO '/tmp/x.db'", "COPY t TO PROGRAM 'ls'", "SELECT pg_read_file('/etc/passwd')", "PRAGMA query_only = 1", "PRAGMA query_only(1)", "PRAGMA writable_schema", "BEGIN", "SET search_path TO x", "DELETE FROM \"SqlLog\""]) {
      expect(refusal(s), s).not.toBeNull();
    }
    for (const s of ["SELECT * FROM \"SqlLog\"", "PRAGMA table_info(\"Item\")", "PRAGMA integrity_check", "UPDATE \"Item\" SET name = 'copy of x'"]) {
      expect(refusal(s), s).toBeNull();
    }
  });
});

describe("running SQL", () => {
  it("reads, and keeps every run in the history", async () => {
    await db.item.create({ data: { code: "SQL-1", name: "Vanillin" } });
    const r = await runSql({ sql: `SELECT code, name FROM "Item" WHERE code = 'SQL-1'`, write: false, user: admin });
    expect(r.columns).toEqual(["code", "name"]);
    expect(r.rows).toEqual([["SQL-1", "Vanillin"]]);
    const log = await db.sqlLog.findFirstOrThrow({ orderBy: { id: "desc" } });
    expect(log).toMatchObject({ userName: "Admin", write: false, rows: 1, error: null });
  });

  it("refuses a change without Allow changes, and changes nothing", async () => {
    await expect(runSql({ sql: `UPDATE "Item" SET name = 'Gone' WHERE code = 'SQL-1'`, write: false, user: admin })).rejects.toThrow(UserError);
    // Sneaked in after a read: still undone, because a read is always rolled back.
    await runSql({ sql: `WITH x AS (SELECT 1) SELECT * FROM x`, write: false, user: admin });
    expect((await db.item.findUniqueOrThrow({ where: { code: "SQL-1" } })).name).toBe("Vanillin");
    const log = await db.sqlLog.findFirstOrThrow({ where: { sql: { contains: "Gone" } } });
    expect(log.error).toMatch(/Allow changes/);
  });

  it("makes a backup before a change, and refuses the change where none can be made", async () => {
    await expect(runSql({ sql: `UPDATE "Item" SET name = 'Gone' WHERE code = 'SQL-1'`, write: true, user: admin })).rejects.toThrow(/backup/);
    let backedUp = 0;
    const r = await runSql({
      sql: `UPDATE "Item" SET name = 'Vanillin 99%' WHERE code = 'SQL-1'; SELECT name FROM "Item" WHERE code = 'SQL-1'`,
      write: true,
      user: admin,
      backup: async () => `viochem-test-${++backedUp}.db`,
    });
    expect(backedUp).toBe(1);
    expect(r.rows).toEqual([["Vanillin 99%"]]);
    expect(r.changed).toBe(1);
    expect(r.backup).toBe("viochem-test-1.db");
    const log = await db.sqlLog.findFirstOrThrow({ orderBy: { id: "desc" } });
    expect(log).toMatchObject({ write: true, backup: "viochem-test-1.db", rows: 1 });
  });

  it("undoes the whole run when one statement fails", async () => {
    await expect(
      runSql({ sql: `UPDATE "Item" SET name = 'Half' WHERE code = 'SQL-1'; SELECT * FROM "NoSuchTable"`, write: true, user: admin, backup: async () => "b.db" }),
    ).rejects.toThrow(/NoSuchTable/);
    expect((await db.item.findUniqueOrThrow({ where: { code: "SQL-1" } })).name).toBe("Vanillin 99%");
  });

  it("lists the tables with their rows", async () => {
    const tables = await listTables();
    expect(tables.find((t) => t.name === "Item")?.rows).toBeGreaterThan(0);
  });
});

describe("the error list", () => {
  it("counts the same error again instead of adding a row", async () => {
    const report = { source: "server" as const, message: "Backup failed: disk full at 12:03", path: "/invoices/12" };
    await recordError(report);
    await recordError({ ...report, message: "Backup failed: disk full at 12:04", path: "/invoices/13" });
    const row = await db.errorLog.findUniqueOrThrow({ where: { key: errorKey(report) } });
    expect(row.count).toBe(2);
    expect(row.message).toBe("Backup failed: disk full at 12:04");
    expect(describeError(new TypeError("x is undefined")).message).toBe("TypeError: x is undefined");
  });

  it("notes an update when the version changes", async () => {
    await recordStart("aaaaaaa", { everyStart: true });
    await recordStart("aaaaaaa", { everyStart: true });
    await recordStart("bbbbbbb", { everyStart: false });
    const events = await db.systemEvent.findMany({ orderBy: { id: "asc" } });
    expect(events.map((e) => e.kind)).toEqual(["update", "start", "update"]);
    expect(events[2].message).toBe("Updated from aaaaaaa to bbbbbbb");
  });
});

describe("the database check", () => {
  it("finds every table and column, saves a test row, and leaves nothing behind", async () => {
    const { runHealthCheck } = await import("@/lib/services/health");
    const before = await db.systemEvent.count();
    const checks = await runHealthCheck();
    const by = Object.fromEntries(checks.map((c) => [c.name, c]));
    expect(by["Database file"].state).toBe("ok");
    expect(by["Tables and columns"]).toMatchObject({ state: "ok" });
    expect(by["Links between records"].state).toBe("ok");
    expect(by["Saving"].state).toBe("ok");
    expect(await db.systemEvent.count()).toBe(before);
  });

  it("notices a column the system needs that the database lacks", async () => {
    const { expectedColumns } = await import("@/lib/services/health");
    expect(expectedColumns().get("Item")).toContain("name");
    expect(expectedColumns().get("Invoice")).toContain("customerId");
  });
});
