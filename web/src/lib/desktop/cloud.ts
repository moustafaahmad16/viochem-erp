import { writeFileSync } from "node:fs";
import path from "node:path";
import { UserError } from "@/lib/services/errors";
import { backupNow } from "./backup";

const SQLITE_HEADER = Buffer.from("SQLite format 3\0", "latin1");

/** True when the file is a VIOCHEM database: a SQLite file with the app's tables in it. */
export function isViochemBackup(file: Buffer) {
  return (
    file.length > SQLITE_HEADER.length &&
    file.subarray(0, SQLITE_HEADER.length).equals(SQLITE_HEADER) &&
    file.includes("_viochem_migrations") &&
    file.includes('CREATE TABLE "User"')
  );
}

/**
 * Online restore (VIOCHEM_CLOUD). The running server holds the database open, so the uploaded file
 * waits beside it as restore-pending.db and cloud/start.mjs puts it in place when the server starts
 * again. The data as it is now is backed up first, so the restore can be undone the same way.
 * Returns the name of that backup. The caller then stops the server; Railway starts it again.
 */
export async function stageRestore(file: Buffer): Promise<string> {
  if (!isViochemBackup(file)) throw new UserError("This file isn't a VIOCHEM backup. Choose a .db file from the backups folder.");
  const before = await backupNow();
  writeFileSync(path.join(process.env.VIOCHEM_DATA_DIR ?? "", "restore-pending.db"), file);
  return before.name;
}

/** Stops the server a moment after the page has its answer, so it starts again with the restored data. */
export function restartSoon() {
  setTimeout(() => process.exit(0), 1500).unref();
}
