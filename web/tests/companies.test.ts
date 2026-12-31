import { describe, expect, it, vi } from "vitest";
import { DEFAULT_COMPANY, logoDataUrl, nameLogo, parseLogo } from "@/lib/company";
import { db } from "@/lib/db";
import { cleanSlug, copyVariables, createOnlineCopy, databaseName, urlForDatabase, type CopyRequest } from "@/lib/owner/provision";
import { getCompany } from "@/lib/services/company";
import { setUpCompany } from "@/lib/services/company-setup";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe("a company's name and logo", () => {
  it("is VIOCHEM's until a system is set up as another company", async () => {
    expect(DEFAULT_COMPANY.name).toBe("VIOCHEM");
    const c = await getCompany();
    if (c.name === "VIOCHEM") expect(c.isViochem).toBe(true);
  });

  it("takes a small image as a logo, and refuses other files and big ones", () => {
    const ok = logoDataUrl("image/png", PNG);
    expect("url" in ok && ok.url.startsWith("data:image/png;base64,")).toBe(true);
    expect(parseLogo("url" in ok ? ok.url : "")?.bytes).toEqual(Buffer.from(PNG));
    expect(logoDataUrl("application/pdf", PNG)).toEqual({ error: "The logo should be a PNG, JPEG, WebP or SVG image." });
    expect("error" in logoDataUrl("image/png", new Uint8Array(50_000))).toBe(true);
    expect(parseLogo("javascript:alert(1)")).toBeNull();
    expect(parseLogo("data:text/html;base64,PGI+")).toBeNull();
  });

  it("draws the company's name when it has no logo, with its letters escaped", () => {
    expect(nameLogo("Nour <Electric>")).toContain("Nour &lt;Electric&gt;");
  });
});

describe("setting up a new system's company", () => {
  it("can't be done once the system has users, so nobody inside a company can rename it or change its trade", async () => {
    if (!(await db.user.count())) await db.user.create({ data: { email: "company@test.local", name: "Company Test", role: "ADMIN", passwordHash: "x" } });
    await expect(setUpCompany({ name: "Other Co", industry: "electrical" })).rejects.toThrow("can't change after");
  });
});

const request: CopyRequest = { name: "Nour Electric", tradingName: "", industry: "electrical", slug: "Nour Electric", adminEmail: "owner@nour.test", adminPassword: "a-long-password", logo: null };
const env = { databaseUrl: "postgresql://owner:pw@ep-x.neon.tech/neondb?sslmode=require", vercelToken: "tok", vercelTeamId: "team_1" };

function fakeVercel(fail?: string) {
  const calls: { method: string; url: string; body: unknown }[] = [];
  const fetcher = vi.fn(async (url: URL | string, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    calls.push({ method, url: u.pathname + u.search, body: init?.body ? JSON.parse(String(init.body)) : null });
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    if (fail && u.pathname.startsWith(fail)) return json(400, { error: { message: "nope" } });
    if (u.pathname === "/v11/projects") return json(200, { id: "prj_new", link: { repoId: 42 } });
    if (u.pathname === "/v13/deployments") return json(200, { id: "dpl_1" });
    if (u.pathname === "/v9/projects/prj_new/domains") return json(200, { domains: [{ name: "nour-electric-team.vercel.app" }] });
    return json(200, {});
  });
  return { calls, fetcher: fetcher as unknown as typeof fetch };
}

describe("making a new company's online copy", () => {
  it("cleans the web address name and names the database after it", () => {
    expect(cleanSlug("Nour Electric")).toBe("nour-electric");
    expect(cleanSlug("1abc")).toBeNull();
    expect(cleanSlug("ab")).toBeNull();
    expect(cleanSlug('x"; DROP DATABASE neondb; --')).toBeNull();
    expect(databaseName("nour-electric")).toBe("co_nour_electric");
    expect(urlForDatabase(env.databaseUrl, "co_nour_electric")).toBe("postgresql://owner:pw@ep-x.neon.tech/co_nour_electric?sslmode=require");
  });

  it("gives the copy its own database, a new session secret and the company's details", () => {
    const a = copyVariables(request, "postgresql://db-a");
    const b = copyVariables(request, "postgresql://db-a");
    expect(a).toMatchObject({ DATABASE_URL: "postgresql://db-a", INDUSTRY: "electrical", COMPANY_NAME: "Nour Electric", COMPANY_TRADING_NAME: "Nour Electric", ADMIN_EMAIL: "owner@nour.test" });
    expect(a.SESSION_SECRET).toHaveLength(64);
    expect(a.SESSION_SECRET).not.toBe(b.SESSION_SECRET);
    expect(a).not.toHaveProperty("COMPANY_LOGO");
    expect(a).not.toHaveProperty("OWNER_PASSWORD");
  });

  it("makes the database, the Vercel project from folder web, and its first deployment from main", async () => {
    const sql: string[] = [];
    const { calls, fetcher } = fakeVercel();
    const made = await createOnlineCopy(request, env, async (s) => void sql.push(s), fetcher);
    expect(sql).toEqual(['CREATE DATABASE "co_nour_electric"']);
    expect(made).toEqual({ databaseName: "co_nour_electric", vercelProjectId: "prj_new", url: "https://nour-electric-team.vercel.app" });
    const project = calls.find((c) => c.url.startsWith("/v11/projects"))!;
    expect(project.url).toBe("/v11/projects?teamId=team_1");
    expect(project.body).toMatchObject({ name: "nour-electric", rootDirectory: "web", gitRepository: { type: "github", repo: "moustafaahmad16/viochem-erp" } });
    const vars = (project.body as { environmentVariables: { key: string; value: string }[] }).environmentVariables;
    expect(vars.find((v) => v.key === "DATABASE_URL")?.value).toContain("/co_nour_electric?");
    expect(calls.find((c) => c.url.startsWith("/v13/deployments"))?.body).toMatchObject({ project: "prj_new", gitSource: { repoId: 42, ref: "main" } });
  });

  it("leaves nothing half made when Vercel refuses", async () => {
    const sql: string[] = [];
    const { calls, fetcher } = fakeVercel("/v13/deployments");
    await expect(createOnlineCopy(request, env, async (s) => void sql.push(s), fetcher)).rejects.toThrow("Vercel refused: nope");
    expect(sql).toEqual(['CREATE DATABASE "co_nour_electric"', 'DROP DATABASE IF EXISTS "co_nour_electric"']);
    expect(calls.some((c) => c.method === "DELETE" && c.url.startsWith("/v9/projects/prj_new"))).toBe(true);
  });

  it("says so when the database name is taken, without touching Vercel", async () => {
    const { calls, fetcher } = fakeVercel();
    await expect(createOnlineCopy(request, env, async () => { throw new Error('database "co_nour_electric" already exists'); }, fetcher)).rejects.toThrow("already exists. Choose another web address name.");
    expect(calls).toHaveLength(0);
  });
});
