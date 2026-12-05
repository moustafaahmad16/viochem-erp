import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { isSqlite, sameName } from "@/lib/db";
import { statements } from "@/lib/desktop/migrate";

describe("the Windows app", () => {
  it("splits a migration into statements, leaving out comments", () => {
    const sql = `-- CreateTable\nCREATE TABLE "A" (\n  "id" INTEGER\n);\n\n-- Seed\nINSERT INTO "A" VALUES\n  (1),\n  (2);\n`;
    expect(statements(sql)).toEqual([`CREATE TABLE "A" (\n  "id" INTEGER\n)`, `INSERT INTO "A" VALUES\n  (1),\n  (2)`]);
  });

  it("never rebuilds a table other tables point at, which would delete their rows", () => {
    // Migrations run in a transaction, where SQLite ignores "PRAGMA foreign_keys=OFF", so dropping
    // a table such as Invoice cascades and empties InvoiceLine. Add columns in place instead.
    const schema = readFileSync("prisma/schema.prisma", "utf8");
    const pointedAt = new Set([...schema.matchAll(/^\s+\w+\s+(\w+)\??\s+@relation\([^)]*fields:/gm)].map((m) => m[1]));
    const dir = "prisma/sqlite/migrations";
    const drops = readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .flatMap((e) => [...readFileSync(path.join(dir, e.name, "migration.sql"), "utf8").matchAll(/DROP TABLE "(\w+)"/g)].map((m) => `${e.name}: ${m[1]}`))
      .filter((d) => pointedAt.has(d.split(": ")[1]));
    expect(pointedAt.has("Invoice")).toBe(true);
    expect(drops).toEqual([]);
  });

  it("answers viochem.local with this computer's address on the asker's network", () => {
    const lanName = createRequire(import.meta.url)("../desktop/lan-name.js");
    const ours = [
      { address: "172.20.16.1", netmask: "255.255.240.0" }, // a virtual adapter (WSL)
      { address: "192.168.1.7", netmask: "255.255.255.0" }, // the office Wi-Fi
    ];
    const ask = (name: string, port = 5353, from = "192.168.1.50") => lanName.reply({ id: 7, type: "query", questions: [{ name, type: "A", class: "IN" }] }, { address: from, port }, ours);
    expect(ask("VIOCHEM.local").response.answers[0].data).toBe("192.168.1.7");
    expect(ask("viochem.local").unicast).toBe(false);
    // A simple resolver (asking from another port) gets a direct reply that repeats its question.
    const direct = ask("viochem.local", 51000);
    expect(direct.unicast).toBe(true);
    expect(direct.response.id).toBe(7);
    expect(direct.response.questions[0].name).toBe("viochem.local");
    expect(ask("viochem.local", 5353, "172.20.20.3").response.answers[0].data).toBe("172.20.16.1");
    expect(ask("printer.local")).toBeNull();
    expect(ask("viochem.local", 5353, "10.0.0.9")).toBeNull();
  });

  it("matches names regardless of case", () => {
    expect(sameName("Givaudan SA", "GIVAUDAN sa")).toBe(true);
    expect(sameName("Givaudan", "Givaudan SA")).toBe(false);
  });

  describe.skipIf(!isSqlite())("on a SQLite file", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "viochem-backups-"));
    process.env.VIOCHEM_DATA_DIR = dir;
    afterAll(() => {
      delete process.env.VIOCHEM_DATA_DIR;
      rmSync(dir, { recursive: true, force: true });
    });

    it("backs up a complete copy that opens on its own, keeping only the newest", async () => {
      const { writeConfig } = await import("@/lib/desktop/config");
      const { backupNow, listBackups } = await import("@/lib/desktop/backup");
      writeConfig({ backupDir: path.join(dir, "backups"), keepBackups: 1 });
      const b = await backupNow();
      const copy = new PrismaClient({ datasourceUrl: `file:${b.path}` });
      expect(await copy.ledgerAccount.count()).toBeGreaterThan(50);
      await copy.$disconnect();
      await backupNow();
      expect(listBackups()).toHaveLength(1);
      expect(readdirSync(path.join(dir, "backups"))).toHaveLength(1);
    });
  });
});
