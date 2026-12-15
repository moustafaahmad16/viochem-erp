// Starts VIOCHEM online (Railway, see README.md beside this file). Runs in place of `node server.js`:
// finds the data folder on the volume, puts an uploaded backup in place if one is waiting, then starts
// the server. The data folder must be a Railway volume, or every redeploy would wipe the data.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";

const dir = process.env.VIOCHEM_DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH;
if (!dir) {
  console.error(
    "No volume. In Railway, add a volume to this service (right-click the service, Attach volume, mount path /data) and redeploy. " +
      "Without one, everything entered would be lost at the next deploy.",
  );
  process.exit(1);
}
mkdirSync(dir, { recursive: true });
const dbFile = path.join(dir, "viochem.db");

// A backup uploaded under Settings, Sharing and backups. The page already saved a copy of the data
// as it was, so the old file can simply be replaced. Its leftover journal files must go with it.
const pending = path.join(dir, "restore-pending.db");
if (existsSync(pending)) {
  for (const suffix of ["-wal", "-shm", "-journal"]) rmSync(dbFile + suffix, { force: true });
  renameSync(pending, dbFile);
  console.log("Restored the uploaded backup.");
}

// The key that signs sign-in cookies: SESSION_SECRET if set, or one made on the first start and kept
// on the volume, so nobody has to invent one and people stay signed in across deploys.
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  const secretFile = path.join(dir, "session-secret");
  if (!existsSync(secretFile)) writeFileSync(secretFile, randomBytes(48).toString("base64url"), { mode: 0o600 });
  process.env.SESSION_SECRET = readFileSync(secretFile, "utf8").trim();
}

process.env.VIOCHEM_DATA_DIR = dir;
process.env.VIOCHEM_CLOUD = "1";
// One connection: a SQLite file takes one writer at a time, and this way requests queue instead of failing.
process.env.DATABASE_URL ||= `file:${dbFile}?connection_limit=1&socket_timeout=60`;
// Every address, so Railway's proxy reaches it. Not ||=: the container already has
// HOSTNAME set to its own name, and listening only there makes the site "fail to respond".
process.env.HOSTNAME = "0.0.0.0";
process.env.NODE_ENV = "production";

await import(pathToFileURL(path.join(process.cwd(), "server.js")).href);
