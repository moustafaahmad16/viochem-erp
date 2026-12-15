import { statSync } from "node:fs";
import path from "node:path";
import { db, isSqlite } from "@/lib/db";
import { appVersion, deployedCommit, isCloud, isDesktop } from "@/lib/desktop/config";

/** The admin page's Updates tab: what is running, what changed in the database, and what changed in the code. */

const REPO = "moustafaahmad16/viochem-erp";
const startedAt = new Date(Date.now() - process.uptime() * 1000);

export type SystemInfo = { where: string; version: string; commit: string | null; startedAt: Date; node: string; database: string; size: number | null };

export async function systemInfo(): Promise<SystemInfo> {
  return {
    where: isCloud() ? "Online (Railway)" : isDesktop() ? "Windows app" : "Website",
    version: appVersion(),
    commit: deployedCommit(),
    startedAt,
    node: process.version,
    database: isSqlite() ? "SQLite" : "PostgreSQL",
    size: await databaseSize(),
  };
}

async function databaseSize(): Promise<number | null> {
  try {
    if (isSqlite()) {
      const file = (process.env.DATABASE_URL ?? "").slice("file:".length).split("?")[0];
      const full = path.isAbsolute(file) ? file : path.resolve("prisma", file);
      let total = statSync(full).size;
      try {
        total += statSync(`${full}-wal`).size;
      } catch {
        // No write-ahead file right now.
      }
      return total;
    }
    const [r] = await db.$queryRawUnsafe<{ size: bigint }[]>(`SELECT pg_database_size(current_database()) AS size`);
    return Number(r.size);
  } catch {
    return null;
  }
}

export type Migration = { name: string; at: Date | null };

/** Database changes applied, newest first. */
export async function appliedMigrations(): Promise<Migration[]> {
  try {
    if (isSqlite()) {
      const rows = await db.$queryRawUnsafe<{ name: string; appliedAt: string }[]>(`SELECT "name", "appliedAt" FROM "_viochem_migrations" ORDER BY "name" DESC`);
      return rows.map((r) => ({ name: r.name, at: r.appliedAt ? new Date(r.appliedAt) : null }));
    }
    const rows = await db.$queryRawUnsafe<{ name: string; at: Date | null }[]>(
      `SELECT migration_name AS "name", finished_at AS "at" FROM "_prisma_migrations" WHERE rolled_back_at IS NULL ORDER BY migration_name DESC`,
    );
    return rows;
  } catch {
    return [];
  }
}

/** "20261214190000_sub_accounts" as "sub accounts". */
export const migrationLabel = (name: string) => name.replace(/^\d+_/, "").replace(/_/g, " ");

export type Change = { number: number; title: string; url: string; mergedAt: Date; live: boolean | null };

/**
 * The latest changes merged into the system's code on GitHub, and whether each one is already in the
 * version running here (null when that can't be told, as on the Windows app). Empty when GitHub can't be reached.
 */
export async function recentChanges(): Promise<{ changes: Change[]; waiting: number | null }> {
  const get = async <T,>(url: string): Promise<T | null> => {
    try {
      const res = await fetch(`https://api.github.com/repos/${REPO}/${url}`, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "viochem-erp" },
        signal: AbortSignal.timeout(5000),
        next: { revalidate: 600 },
      });
      return res.ok ? ((await res.json()) as T) : null;
    } catch {
      return null;
    }
  };
  const pulls = await get<{ number: number; title: string; html_url: string; merged_at: string | null; merge_commit_sha: string | null }[]>(
    "pulls?state=closed&base=main&sort=updated&direction=desc&per_page=30",
  );
  if (!pulls) return { changes: [], waiting: null };
  const commit = deployedCommit();
  // Commits on main that came after the one running here.
  const compare = commit ? await get<{ status: string; ahead_by: number; commits: { sha: string }[] }>(`compare/${commit}...main`) : null;
  const notYet = compare ? new Set(compare.commits.map((c) => c.sha)) : null;
  const changes = pulls
    .filter((p) => p.merged_at)
    .map((p) => ({
      number: p.number,
      title: p.title,
      url: p.html_url,
      mergedAt: new Date(p.merged_at!),
      live: notYet && p.merge_commit_sha ? !notYet.has(p.merge_commit_sha) : null,
    }))
    .sort((a, b) => b.mergedAt.getTime() - a.mergedAt.getTime())
    .slice(0, 15);
  return { changes, waiting: compare ? compare.ahead_by : null };
}
