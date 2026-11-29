// Saves every screen of a running VIOCHEM server as files, for the online preview (see preview/README.md).
//
//   node preview/snapshot.mjs --url http://localhost:3000 --base /viochem-erp --lang en --other /viochem-erp/ar --out ../_site
//
// The server must have been built with VIOCHEM_PREVIEW_BASE set to --base, and must hold demo data only.
// Pages are fetched signed in as the first admin, starting at the dashboard and following links. Each
// kind of document page (an invoice, a product…) is kept a few times, not once per record, so the
// preview stays small. The pages keep the app's own scripts, so menus, tabs and pop-ups still work;
// preview/shim.js stops anything that would save, and switches language between the two copies.
import { mkdirSync, readFileSync, writeFileSync, cpSync, existsSync } from "node:fs";
import path from "node:path";
import { SignJWT } from "jose";
import { PrismaClient } from "@prisma/client";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  if (i > 0) return process.argv[i + 1];
  if (fallback === undefined) throw new Error(`--${name} is needed`);
  return fallback;
};
const server = arg("url", "http://localhost:3000").replace(/\/$/, "");
const base = arg("base").replace(/\/$/, "");
const lang = arg("lang", "en");
const other = arg("other", "").replace(/\/$/, "");
const out = path.resolve(arg("out"));
const perKind = Number(arg("per-kind", "10"));
const perPage = Number(arg("per-page", "8"));
const limit = Number(arg("limit", "700"));
const web = path.resolve(import.meta.dirname, "..");

// Signed in as the first admin, with a session cookie made the way the app makes one.
const db = new PrismaClient();
const admin = await db.user.findFirst({ where: { role: "ADMIN", active: true }, orderBy: { id: "asc" } });
await db.$disconnect();
if (!admin) throw new Error("There is no admin user to see the pages as.");
if (!process.env.SESSION_SECRET) throw new Error("Set SESSION_SECRET to the server's.");
const token = await new SignJWT({ uid: admin.id })
  .setProtectedHeader({ alg: "HS256" })
  .setIssuedAt()
  .setExpirationTime("1d")
  .sign(new TextEncoder().encode(process.env.SESSION_SECRET));
const cookie = `viochem_session=${token}; viochem_lang=${lang}`;

// Downloads, uploads and generated files aren't pages, so they aren't followed.
const SKIP = [/^\/api\//, /^\/export\//, /^\/_next\//, /\/documents\//, /\/sheet\/?$/, /\/template\//, /^\/settings\/eta\/signer\/?$/, /^\/settings\/reps\/inbox\/?$/, /^\/login\/?$/, /^\/reset-password\/?$/];

/** "/products/12/?tab=movements" as the path inside the app, with a trailing slash, and its query. */
function parse(href) {
  if (!href || href.startsWith("//") || !href.startsWith("/")) return null;
  let rel = href === base || href.startsWith(`${base}/`) ? href.slice(base.length) || "/" : href;
  rel = rel.replace(/&amp;/g, "&").split("#")[0];
  let [p, q = ""] = rel.split("?");
  if (!p.endsWith("/")) p += "/";
  if (SKIP.some((r) => r.test(p))) return null;
  q = new URLSearchParams(q);
  q.delete("_rsc");
  q.sort();
  return { path: p, query: q.toString() };
}

const kind = (p) => p.replace(/\/\d+(?=\/)/g, "/:id");
const variant = (q) => encodeURIComponent(q).replace(/%/g, "~");
const fileOf = (p, q) => path.join(out, p, q ? `__q/${variant(q)}` : "", "index.html");

const queue = [{ path: "/", query: "" }];
const seen = new Set(["/"]);
const kinds = new Map();
const queries = new Map();
const saved = new Map(); // key → html
const missed = [];

while (queue.length && saved.size < limit) {
  const { path: p, query: q } = queue.shift();
  const key = q ? `${p}?${q}` : p;
  const res = await fetch(`${server}${base}${p === "/" ? "" : p}${q ? `?${q}` : ""}`, { headers: { cookie }, redirect: "follow" });
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !type.includes("text/html")) {
    if (!res.ok) missed.push(`${res.status} ${key}`);
    continue;
  }
  const html = await res.text();
  saved.set(key, html);
  for (const m of html.matchAll(/\s(?:href|action)="([^"]*)"/g)) {
    const link = parse(m[1]);
    if (!link) continue;
    const k = link.query ? `${link.path}?${link.query}` : link.path;
    if (seen.has(k)) continue;
    seen.add(k);
    if (link.query) {
      const n = queries.get(link.path) ?? 0;
      if (n >= perPage) continue;
      queries.set(link.path, n + 1);
    }
    const kd = kind(link.path);
    if (kd !== link.path) {
      const ids = kinds.get(kd) ?? new Set();
      if (!ids.has(link.path) && ids.size >= perKind) continue;
      ids.add(link.path);
      kinds.set(kd, ids);
    }
    queue.push(link);
  }
}

// Links within the preview: the app's own links get the folder in front; a link with a query that
// was saved goes straight to its saved copy.
function rewrite(html) {
  return html.replace(/(\s(?:href|src|action)=")(\/[^"]*)"/g, (all, attr, href) => {
    if (href.startsWith("//")) return all;
    const inside = href === base || href.startsWith(`${base}/`);
    if (!inside && (href.startsWith("/_next/") || /\.\w{2,4}(\?|$)/.test(href))) return `${attr}${base}${href}"`;
    const link = parse(href);
    if (!link) return inside ? all : `${attr}${base}${href}"`;
    const k = link.query ? `${link.path}?${link.query}` : link.path;
    if (link.query && saved.has(k)) return `${attr}${base}${link.path}__q/${variant(link.query)}/"`;
    if (inside) return all;
    return `${attr}${base}${link.path}${link.query ? `?${link.query}` : ""}"`;
  });
}

const shim = `<script src="${base}/_preview/shim.js"></script>`;
for (const [key, html] of saved) {
  const [p, q = ""] = key.split("?");
  const file = fileOf(p, q);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, rewrite(html).replace(/<head([^>]*)>/, `<head$1>${shim}`));
}

// The app's scripts, styles and pictures, where the pages look for them.
cpSync(path.join(web, ".next/static"), path.join(out, "_next/static"), { recursive: true });
cpSync(path.join(web, "public"), out, { recursive: true });

const variants = [...saved.keys()].filter((k) => k.includes("?"));
const template = readFileSync(path.join(import.meta.dirname, "shim.js"), "utf8");
mkdirSync(path.join(out, "_preview"), { recursive: true });
writeFileSync(
  path.join(out, "_preview/shim.js"),
  template.replace("__CONFIG__", JSON.stringify({ base, other, lang, variants, built: new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", day: "2-digit", month: "short", year: "numeric" }).format(new Date()) })),
);
if (missed.length) console.log(`Not saved:\n  ${missed.join("\n  ")}`);
if (!existsSync(path.join(out, "index.html"))) throw new Error("The dashboard wasn't saved.");
console.log(`Saved ${saved.size} pages (${variants.length} with filters or tabs) in ${out}.`);
if (missed.length) console.log(`Not saved:\n  ${missed.join("\n  ")}`);
