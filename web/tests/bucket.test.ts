import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keysIn, uploadToBucket } from "@/lib/desktop/bucket";
import { offsiteStatus } from "@/lib/desktop/offsite";

/** A pretend S3 bucket: keeps what is put, lists it, deletes on request, and checks every call is signed. */
function fakeBucket() {
  const objects = new Map<string, Buffer>();
  const unsigned: string[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (!/^AWS4-HMAC-SHA256 Credential=key-id\/\d{8}\/auto\/s3\/aws4_request/.test(req.headers.authorization ?? "")) unsigned.push(`${req.method} ${url.pathname}`);
    const key = decodeURIComponent(url.pathname.replace(/^\/backups\/?/, ""));
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      if (req.method === "PUT") objects.set(key, Buffer.concat(chunks));
      else if (req.method === "DELETE") objects.delete(key);
      else if (req.method === "GET" && url.searchParams.get("list-type") === "2") {
        res.setHeader("Content-Type", "application/xml");
        return res.end(`<ListBucketResult><IsTruncated>false</IsTruncated>${[...objects.keys()].map((k) => `<Contents><Key>${k}</Key></Contents>`).join("")}</ListBucketResult>`);
      }
      res.end();
    });
  });
  return { server, objects, unsigned };
}

describe("off-site copies to a storage bucket (online)", () => {
  const bucket = fakeBucket();
  const dir = mkdtempSync(path.join(tmpdir(), "viochem-bucket-"));
  const env = { ...process.env };

  beforeAll(async () => {
    await new Promise<void>((r) => bucket.server.listen(0, "127.0.0.1", r));
    Object.assign(process.env, {
      VIOCHEM_DATA_DIR: dir,
      VIOCHEM_CLOUD: "1",
      BACKUP_S3_ENDPOINT: `http://127.0.0.1:${(bucket.server.address() as AddressInfo).port}/`,
      BACKUP_S3_BUCKET: "backups",
      BACKUP_S3_ACCESS_KEY_ID: "key-id",
      BACKUP_S3_SECRET_ACCESS_KEY: "secret",
    });
  });
  afterAll(() => {
    process.env = env;
    (bucket.server as Server).close();
  });

  it("uploads the backup, keeps 14 days and a month each, and records the copy", async () => {
    // Twenty old daily backups already in the bucket.
    for (let d = 1; d <= 20; d++) bucket.objects.set(`viochem-2026-11-${String(d).padStart(2, "0")}-0900.db`, Buffer.from("old"));
    const file = path.join(dir, "viochem-2026-12-15-2300.db");
    writeFileSync(file, "SQLite format 3\0 the data");
    const now = new Date(2026, 11, 15, 23, 1);
    expect(await uploadToBucket(file, now)).toBe("backups/viochem-2026-12-15-2300.db");
    expect(bucket.objects.get("viochem-2026-12-15-2300.db")?.toString()).toBe("SQLite format 3\0 the data");
    // The new one plus the 13 newest of November (14 days), which includes November's newest for the month.
    expect(bucket.objects.size).toBe(14);
    expect(bucket.objects.has("viochem-2026-11-07-0900.db")).toBe(false);
    expect(bucket.objects.has("viochem-2026-11-08-0900.db")).toBe(true);
    expect(bucket.unsigned).toEqual([]);
    const status = offsiteStatus(now);
    expect(status.state).toBe("ok");
    if (status.state !== "off") expect(status.dir).toBe("backups (127.0.0.1:" + (bucket.server.address() as AddressInfo).port + ")");
  });

  it("says why when the bucket can't be reached, and the dashboard shows it", async () => {
    process.env.BACKUP_S3_ENDPOINT = "http://127.0.0.1:1";
    const file = path.join(dir, "viochem-2026-12-16-2300.db");
    writeFileSync(file, "x");
    const later = new Date(2026, 11, 18, 9, 0);
    await expect(uploadToBucket(file, later)).rejects.toThrow(/Couldn't reach the backup bucket/);
    const status = offsiteStatus(later);
    expect(status.state).toBe("stale");
    if (status.state !== "off") expect(status.error).toMatch(/Couldn't reach the backup bucket/);
  });

  it("reads object names from a listing", () => {
    expect(keysIn("<Contents><Key>a.db</Key></Contents><Contents><Key>b&amp;c.db</Key></Contents>")).toEqual(["a.db", "b&c.db"]);
  });
});
