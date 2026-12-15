import { createHash } from "node:crypto";
import { db } from "@/lib/db";

/**
 * The admin page's error list and update history. Writing here must never break what the user is
 * doing, so every function swallows its own failures (a full disk, a locked file) after one line on stderr.
 */

/** Rows kept: the newest error kinds, and the newest history events. */
const KEEP_ERRORS = 500;
const KEEP_EVENTS = 500;

export type ErrorReport = { source: "server" | "browser"; message: string; detail?: string | null; path?: string | null };

/** The first line of a message, with numbers that change each time (ids, times) taken out, so repeats group together. */
export function errorKey(r: ErrorReport): string {
  const first = (r.message.split("\n")[0] ?? "").replace(/\d+/g, "#").slice(0, 300);
  const where = (r.path ?? "").replace(/\/\d+(?=\/|$)/g, "/#");
  return createHash("sha1").update(`${r.source}|${where}|${first}`).digest("hex");
}

/** Turns anything thrown or logged into a message and a stack. */
export function describe(e: unknown): { message: string; detail: string | null } {
  if (e instanceof Error) {
    const digest = (e as Error & { digest?: string }).digest;
    return { message: `${e.name === "Error" ? "" : `${e.name}: `}${e.message}`.slice(0, 2000), detail: [e.stack, digest && `digest ${digest}`].filter(Boolean).join("\n").slice(0, 8000) || null };
  }
  const message = typeof e === "string" ? e : (() => {
    try {
      return JSON.stringify(e);
    } catch {
      return String(e);
    }
  })();
  return { message: message.slice(0, 2000), detail: null };
}

// An error being written can itself fail and be logged; this stops that from going round in circles.
let writing = 0;

export async function recordError(r: ErrorReport): Promise<void> {
  if (writing > 3 || !r.message.trim()) return;
  writing++;
  try {
    const key = errorKey(r);
    const now = new Date();
    const found = await db.errorLog.findUnique({ where: { key }, select: { id: true } });
    if (found) {
      await db.errorLog.update({ where: { id: found.id }, data: { count: { increment: 1 }, lastAt: now, detail: r.detail ?? undefined, message: r.message } });
      return;
    }
    const row = await db.errorLog.create({ data: { key, source: r.source, message: r.message, detail: r.detail ?? null, path: r.path ?? null, firstAt: now, lastAt: now } });
    if (row.id > KEEP_ERRORS) await db.errorLog.deleteMany({ where: { id: { lte: row.id - KEEP_ERRORS } } });
  } catch (e) {
    process.stderr.write(`Couldn't record an error for the admin page: ${e instanceof Error ? e.message : e}\n`);
  } finally {
    writing--;
  }
}

export async function recordEvent(kind: "start" | "update" | "migration", message: string, version?: string | null): Promise<void> {
  try {
    const row = await db.systemEvent.create({ data: { kind, message, version: version || null } });
    if (row.id > KEEP_EVENTS) await db.systemEvent.deleteMany({ where: { id: { lte: row.id - KEEP_EVENTS } } });
  } catch (e) {
    process.stderr.write(`Couldn't record "${message}" for the admin page: ${e instanceof Error ? e.message : e}\n`);
  }
}

/**
 * Called once as the server starts. Notes an update when the version differs from the one that ran
 * last. The Windows app and the online copy also note each start; the website starts on every
 * visit after a quiet spell, so there only updates are noted.
 */
export async function recordStart(version: string, { everyStart }: { everyStart: boolean }): Promise<void> {
  try {
    const last = await db.systemEvent.findFirst({ where: { kind: { in: ["start", "update"] }, version: { not: null } }, orderBy: { id: "desc" } });
    if (version && last?.version && last.version !== version) await recordEvent("update", `Updated from ${last.version} to ${version}`, version);
    else if (version && !last) await recordEvent("update", `First start of version ${version}`, version);
    else if (everyStart) await recordEvent("start", "Server started", version);
  } catch (e) {
    process.stderr.write(`Couldn't note the start for the admin page: ${e instanceof Error ? e.message : e}\n`);
  }
}

// Errors already written, so the same one is not written twice when Next.js both reports it and logs it.
const seen = new WeakSet<object>();

/** Records an error from Next.js's onRequestError, with the page it happened on. */
export async function recordRequestError(err: unknown, path: string | undefined, kind: string | undefined): Promise<void> {
  // redirect() and notFound() travel as errors, but aren't faults.
  const digest = err && typeof err === "object" && "digest" in err ? String(err.digest) : "";
  if (/^NEXT_(REDIRECT|NOT_FOUND|HTTP_ERROR_FALLBACK)/.test(digest)) return;
  if (err && typeof err === "object") {
    if (seen.has(err)) return;
    seen.add(err);
  }
  const { message, detail } = describe(err);
  await recordError({ source: "server", message, detail: [kind && `Happened in: ${kind}`, detail].filter(Boolean).join("\n") || null, path: path?.split("?")[0] ?? null });
}

/**
 * Everything the server writes with console.error goes to the admin page as well: failed backups,
 * the inbox, unexpected errors in forms. The console still gets it, unchanged.
 */
export function captureConsoleErrors() {
  const original = console.error.bind(console);
  if ((console.error as { viochem?: boolean }).viochem) return;
  const wrapped = (...args: unknown[]) => {
    original(...args);
    try {
      const words = args.filter((a) => typeof a === "string").join(" ").replace(/^[\s⨯×]+/, "").trim();
      // In development Next.js repeats browser errors here; the browser sends its own.
      if (words.startsWith("[browser]")) return;
      const err = args.find((a): a is Error => a instanceof Error);
      // A moment's wait: when a page fails, Next.js logs the error and also reports it, with the
      // page's address, to onRequestError. That report is the better one, so it wins.
      setTimeout(() => {
        if (err) {
          if (seen.has(err)) return;
          seen.add(err);
        }
        const d = err ? describe(err) : describe(words);
        // "Backup failed" plus the error: the words lead, so the list says what was being done.
        const message = err && words ? `${words}: ${d.message}` : d.message;
        void recordError({ source: "server", message, detail: d.detail });
      }, 100).unref?.();
    } catch {
      // Never let logging break the caller.
    }
  };
  (wrapped as { viochem?: boolean }).viochem = true;
  console.error = wrapped;
}
