import { readFile } from "node:fs/promises";
import path from "node:path";
import { AwsClient } from "aws4fetch";
import { bucketConfig } from "./config";
import { recordCopy, recordFailure, toPrune } from "./offsite";

/**
 * Online off-site copies (VIOCHEM_CLOUD): each daily backup is uploaded to a storage bucket outside
 * Railway, such as Cloudflare R2, so a copy survives if Railway loses the volume. The same files are
 * kept as in a Drive folder: the last 14 days and one a month for a year.
 */
export async function uploadToBucket(file: string, now = new Date()): Promise<string> {
  const config = bucketConfig();
  if (!config) throw new Error("The backup bucket isn't set up.");
  const aws = new AwsClient({ accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey, service: "s3", region: config.region });
  const base = `${config.endpoint}/${encodeURIComponent(config.bucket)}`;
  const name = path.basename(file);
  try {
    const body = await readFile(file);
    const put = await aws.fetch(`${base}/${encodeURIComponent(name)}`, { method: "PUT", body, headers: { "Content-Type": "application/octet-stream" } });
    if (!put.ok) throw new Error(`The backup bucket refused the upload (${put.status}). ${await reason(put)}`.trim());
    const kept = await listNames(aws, base);
    if (!kept.includes(name)) throw new Error("The upload didn't show up in the backup bucket.");
    for (const old of toPrune(kept)) await aws.fetch(`${base}/${encodeURIComponent(old)}`, { method: "DELETE" });
    recordCopy(file, now);
    return `${config.bucket}/${name}`;
  } catch (e) {
    const message = e instanceof Error && e.message.startsWith("The ") ? e.message : `Couldn't reach the backup bucket (${e instanceof Error ? e.message : String(e)}).`;
    recordFailure(message, now);
    throw new Error(message);
  }
}

/** Every backup in the bucket, by name. */
async function listNames(aws: AwsClient, base: string): Promise<string[]> {
  const names: string[] = [];
  let token: string | null = null;
  do {
    const url = new URL(base);
    url.searchParams.set("list-type", "2");
    url.searchParams.set("prefix", "viochem-");
    if (token) url.searchParams.set("continuation-token", token);
    const res = await aws.fetch(url.toString());
    if (!res.ok) throw new Error(`The backup bucket couldn't be listed (${res.status}). ${await reason(res)}`.trim());
    const xml = await res.text();
    names.push(...keysIn(xml));
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? (/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml)?.[1] ?? null) : null;
  } while (token);
  return names;
}

/** The object names in an S3 ListObjectsV2 answer. */
export function keysIn(xml: string): string[] {
  return [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1].replace(/&amp;/g, "&"));
}

/** The storage service's own short explanation, such as "Access Denied". */
async function reason(res: Response) {
  const text = await res.text().catch(() => "");
  return /<Message>([^<]+)<\/Message>/.exec(text)?.[1] ?? "";
}
