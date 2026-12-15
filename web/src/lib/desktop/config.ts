import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import path from "node:path";

/**
 * The Windows app. It starts this server with VIOCHEM_DATA_DIR set to its data folder, which holds
 * the database (viochem.db) and desktop.json: settings that live in environment variables on the
 * website, and that an admin changes from the app instead.
 */
export const isDesktop = () => Boolean(process.env.VIOCHEM_DATA_DIR);

/**
 * The same server run online (Railway, see cloud/README.md) instead of in the Windows app: data in a
 * SQLite file on the server's disk, open to the internet, so it has no first-run page, the session
 * cookie is https-only, and backups are downloaded and restored in the browser.
 */
/**
 * The version shown at the side of every page: the Windows app's (it passes VIOCHEM_VERSION, the
 * same number as its release on GitHub), or online and on the website the commit it was built from.
 */
export const appVersion = () => process.env.VIOCHEM_VERSION || deployedCommit()?.slice(0, 7) || "";

/** The full commit this server was built from, when Railway or Vercel says (the Windows app has none). */
export const deployedCommit = () => process.env.RAILWAY_GIT_COMMIT_SHA || process.env.VERCEL_GIT_COMMIT_SHA || null;

export const isCloud = () => isDesktop() && Boolean(process.env.VIOCHEM_CLOUD);

/**
 * Online, the off-site copy goes to a storage bucket (Cloudflare R2, or any S3-compatible one) instead of
 * a Google Drive folder. Set in Railway's variables; null while any of the four is missing.
 */
export function bucketConfig() {
  const endpoint = process.env.BACKUP_S3_ENDPOINT?.trim().replace(/\/+$/, "");
  const bucket = process.env.BACKUP_S3_BUCKET?.trim();
  const accessKeyId = process.env.BACKUP_S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.BACKUP_S3_SECRET_ACCESS_KEY?.trim();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  return { endpoint, bucket, accessKeyId, secretAccessKey, region: process.env.BACKUP_S3_REGION?.trim() || "auto" };
}

export type DesktopConfig = {
  /** Where daily backups go. Empty means the app's default, Documents\VIOCHEM Backups. */
  backupDir: string;
  /** How many backups to keep; the oldest go first. */
  keepBackups: number;
  /** A Google Drive or OneDrive folder each daily backup is also copied to. Empty means off. */
  offsiteDir: string;
  eta: {
    environment: "preprod" | "production";
    clientId: string;
    clientSecret: string;
    /**
     * Where the e-seal USB token is plugged in: "here", on the computer VIOCHEM is installed on, which
     * signs for every device; or "sender", on the computer invoices are sent from (the accountant's
     * laptop), which runs VIOCHEM signer itself and signs in the browser.
     */
    sealOn: "here" | "sender";
  };
  /** The online inbox sales reps outside the office send customer requests to (see inbox.ts). */
  inbox: InboxConfig;
};

export type SalesRep = { id: number; name: string; code: string; active: boolean };
export type InboxConfig = { url: string; key: string; reps: SalesRep[] };

const DEFAULTS: DesktopConfig = {
  backupDir: "",
  keepBackups: 30,
  offsiteDir: "",
  eta: { environment: "preprod", clientId: "", clientSecret: "", sealOn: "here" },
  inbox: { url: "", key: "", reps: [] },
};

const file = () => path.join(process.env.VIOCHEM_DATA_DIR ?? "", "desktop.json");

export function readConfig(): DesktopConfig {
  let saved: Partial<DesktopConfig> = {};
  try {
    saved = JSON.parse(readFileSync(file(), "utf8"));
  } catch {
    // First start, or no settings saved yet.
  }
  return { ...DEFAULTS, ...saved, eta: { ...DEFAULTS.eta, ...saved.eta }, inbox: { ...DEFAULTS.inbox, ...saved.inbox } };
}

export function writeConfig(change: Partial<DesktopConfig>) {
  const next = { ...readConfig(), ...change };
  mkdirSync(path.dirname(file()), { recursive: true });
  // Written beside it, then swapped in, so a crash never leaves half a file.
  writeFileSync(`${file()}.tmp`, JSON.stringify(next, null, 2));
  renameSync(`${file()}.tmp`, file());
  return next;
}

export function backupDir() {
  return readConfig().backupDir || process.env.VIOCHEM_BACKUP_DIR || path.join(process.env.VIOCHEM_DATA_DIR ?? "", "backups");
}

/** The port this server listens on. */
export const port = () => Number(process.env.PORT ?? 3000);

/** The name other devices on the same Wi-Fi open the app at (the Windows app answers for it). */
export const networkName = () => `http://viochem.local:${port()}`;

// Adapters that aren't the office network: virtual machines, WSL and VPNs.
const VIRTUAL = /vethernet|virtualbox|vmware|hyper-v|wsl|docker|loopback|bluetooth|tailscale|zerotier|vpn/i;

/** Addresses other computers and phones on the same network open the app at, the Wi-Fi or cable's first. */
export function networkAddresses(): string[] {
  const found: { url: string; rank: number }[] = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== "IPv4" || a.internal || a.address.startsWith("169.254.")) continue;
      const lan = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address);
      found.push({ url: `http://${a.address}:${port()}`, rank: VIRTUAL.test(name) ? 2 : lan ? 0 : 1 });
    }
  }
  return found.sort((a, b) => a.rank - b.rank).map((f) => f.url);
}
