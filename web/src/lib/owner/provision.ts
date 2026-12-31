/**
 * Creating a new company's online copy, for the owner page. A copy is the same code as every other
 * company's, deployed as its own Vercel project with its own PostgreSQL database:
 *
 *   1. CREATE DATABASE on the owner's PostgreSQL server (OWNER_DATABASE_URL, a direct connection
 *      whose role may create databases, such as the owner role of a Neon project).
 *   2. A Vercel project from this repository (folder web), with the new database and the company's
 *      details as its variables. Its build applies the database changes and runs prisma/seed.mjs,
 *      which stamps the system with the company and creates its first admin.
 *   3. Its first deployment, from main. After that, every merge to main updates every copy.
 *
 * Nothing here touches any other company's database or project.
 */
import { randomBytes } from "node:crypto";

export const REPO = "moustafaahmad16/viochem-erp";

export type CopyRequest = {
  name: string;
  tradingName: string;
  industry: string;
  slug: string;
  adminEmail: string;
  adminPassword: string;
  /** The logo as a data URL, or null. */
  logo: string | null;
};

export type OwnerEnv = { databaseUrl: string; vercelToken: string; vercelTeamId?: string };

/** Runs one SQL statement on the owner's server, outside any transaction (CREATE DATABASE needs that). */
export type RunSql = (sql: string) => Promise<void>;

/** The web address name: lower-case letters, digits and dashes, starting with a letter. */
export function cleanSlug(typed: string): string | null {
  const s = typed.trim().toLowerCase().replace(/[\s_]+/g, "-");
  return /^[a-z][a-z0-9-]{2,38}[a-z0-9]$/.test(s) && !s.includes("--") ? s : null;
}

/** The new database's name for a slug: co_ and the slug with underscores, which needs no quoting tricks. */
export const databaseName = (slug: string) => `co_${slug.replace(/-/g, "_")}`;

/** The owner's connection string pointed at another database on the same server. */
export function urlForDatabase(ownerUrl: string, db: string): string {
  const u = new URL(ownerUrl);
  u.pathname = `/${db}`;
  return u.toString();
}

export class ProvisionError extends Error {}

async function vercel<T>(env: OwnerEnv, method: string, path: string, body?: unknown, fetcher: typeof fetch = fetch): Promise<T> {
  const url = new URL(`https://api.vercel.com${path}`);
  if (env.vercelTeamId) url.searchParams.set("teamId", env.vercelTeamId);
  const res = await fetcher(url, { method, headers: { Authorization: `Bearer ${env.vercelToken}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } } & T;
  if (!res.ok) throw new ProvisionError(`Vercel refused: ${data.error?.message ?? res.statusText}`);
  return data;
}

/** The variables the copy runs with. Read by its build (migrations, seed) and at run time. */
export function copyVariables(r: CopyRequest, databaseUrl: string): Record<string, string> {
  return {
    DATABASE_URL: databaseUrl,
    SESSION_SECRET: randomBytes(32).toString("hex"),
    ADMIN_EMAIL: r.adminEmail,
    ADMIN_PASSWORD: r.adminPassword,
    INDUSTRY: r.industry,
    COMPANY_NAME: r.name,
    COMPANY_TRADING_NAME: r.tradingName || r.name,
    ...(r.logo ? { COMPANY_LOGO: r.logo } : {}),
  };
}

export type CopyResult = { databaseName: string; vercelProjectId: string; url: string };

/** Make the database, the Vercel project and its first deployment. A failure after the database was made drops it again. */
export async function createOnlineCopy(r: CopyRequest, env: OwnerEnv, runSql: RunSql, fetcher: typeof fetch = fetch): Promise<CopyResult> {
  const slug = cleanSlug(r.slug);
  if (!slug) throw new ProvisionError("The web address name should be 4 to 40 lower-case letters, digits or dashes, starting with a letter.");
  const db = databaseName(slug);
  try {
    await runSql(`CREATE DATABASE "${db}"`);
  } catch (e) {
    throw new ProvisionError(/already exists/i.test(String(e)) ? `A database called ${db} already exists. Choose another web address name.` : `The database couldn't be made: ${e instanceof Error ? e.message : e}`);
  }
  let projectId: string | null = null;
  try {
    const vars = copyVariables(r, urlForDatabase(env.databaseUrl, db));
    const project = await vercel<{ id: string; link?: { repoId?: number } }>(env, "POST", "/v11/projects", {
      name: slug,
      framework: "nextjs",
      rootDirectory: "web",
      gitRepository: { type: "github", repo: REPO },
      environmentVariables: Object.entries(vars).map(([key, value]) => ({ key, value, type: "encrypted", target: ["production", "preview"] })),
    }, fetcher);
    projectId = project.id;
    if (!project.link?.repoId) throw new ProvisionError("Vercel made the project but couldn't link it to the GitHub repository. Check that Vercel's GitHub app can see it.");
    await vercel(env, "POST", "/v13/deployments", { name: slug, project: project.id, target: "production", gitSource: { type: "github", repoId: project.link.repoId, ref: "main" } }, fetcher);
    // Vercel gives the project slug.vercel.app when that is free, and another name when it isn't.
    const domains = await vercel<{ domains?: { name: string }[] }>(env, "GET", `/v9/projects/${project.id}/domains`, undefined, fetcher).catch(() => ({ domains: [] }));
    const host = domains.domains?.find((d) => d.name.endsWith(".vercel.app"))?.name ?? `${slug}.vercel.app`;
    return { databaseName: db, vercelProjectId: project.id, url: `https://${host}` };
  } catch (e) {
    // Leave nothing half made: the project and the database go again, so the same name can be tried once more.
    if (projectId) await vercel(env, "DELETE", `/v9/projects/${projectId}`, undefined, fetcher).catch(() => {});
    await runSql(`DROP DATABASE IF EXISTS "${db}"`).catch(() => {});
    throw e instanceof ProvisionError ? e : new ProvisionError(`The online copy couldn't be made: ${e instanceof Error ? e.message : e}`);
  }
}
