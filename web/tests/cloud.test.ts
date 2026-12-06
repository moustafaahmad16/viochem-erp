import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isViochemBackup } from "@/lib/desktop/cloud";

describe("restoring a backup online", () => {
  const header = Buffer.from("SQLite format 3\0", "latin1");
  const migrations = path.join(__dirname, "../prisma/sqlite/migrations");
  const init = readdirSync(migrations).sort()[0];
  const schema = readFileSync(path.join(migrations, init, "migration.sql"));

  it("takes a SQLite file with VIOCHEM's tables", () => {
    expect(isViochemBackup(Buffer.concat([header, Buffer.alloc(84), schema, Buffer.from(" _viochem_migrations ")]))).toBe(true);
  });

  it("refuses anything else", () => {
    expect(isViochemBackup(Buffer.from("not a database"))).toBe(false);
    expect(isViochemBackup(Buffer.concat([header, Buffer.from("CREATE TABLE other (id)")]))).toBe(false);
    // A VIOCHEM schema in a file that isn't SQLite, such as the migration text itself.
    expect(isViochemBackup(Buffer.concat([schema, Buffer.from(" _viochem_migrations ")]))).toBe(false);
  });
});
