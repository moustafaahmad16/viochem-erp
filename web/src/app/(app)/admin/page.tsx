import Link from "next/link";
import { Badge, Card, Detail, PageHeader, Table, buttonClass } from "@/components/ui";
import { getT } from "@/i18n/server";
import type { T } from "@/i18n/core";
import { adminPageOpen, usesAdminPassword } from "@/lib/admin-lock";
import { requireAdmin } from "@/lib/auth";
import { db, isSqlite } from "@/lib/db";
import { isDesktop } from "@/lib/desktop/config";
import { listTables, MAX_ROWS } from "@/lib/services/sql-console";
import { runHealthCheck } from "@/lib/services/health";
import { appliedMigrations, migrationLabel, recentChanges, systemInfo } from "@/lib/services/updates";
import { deleteSeenErrors, lockAdmin, markErrorsSeen } from "./actions";
import { UnlockForm } from "./unlock";
import { SqlConsole } from "./sql";
import { VioAdmin } from "./vio";

export async function generateMetadata() {
  return { title: (await getT())("Admin") };
}

const TABS = ["errors", "check", "updates", "sql", "vio"] as const;
type Tab = (typeof TABS)[number];

/** A moment as "15 Dec 2026, 23:41", in Egypt's time whatever the server's clock says. */
function when(t: T, d: Date | null | undefined) {
  if (!d) return "";
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  return `${t.date(new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day))))}, ${parts.hour}:${parts.minute}`;
}

const size = (bytes: number | null) => (bytes === null ? "" : bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** For admins: errors the system met, what was updated and when, and the database itself through SQL. */
export default async function AdminPage({ searchParams }: PageProps<"/admin">) {
  const user = await requireAdmin();
  const t = await getT();
  if (!(await adminPageOpen(user))) {
    return (
      <>
        <PageHeader title={t("Admin")} subtitle={t("Errors, updates and direct access to the database")} />
        <UnlockForm fromVariable={usesAdminPassword()} />
      </>
    );
  }
  const sp = await searchParams;
  const tab: Tab = TABS.includes(sp.tab as Tab) ? (sp.tab as Tab) : "errors";
  const errors = await db.errorLog.findMany({ orderBy: { lastAt: "desc" } });
  const isNew = (e: { seenAt: Date | null; lastAt: Date }) => !e.seenAt || e.seenAt < e.lastAt;
  const newCount = errors.filter(isNew).length;
  const labels: Record<Tab, string> = { errors: t("Errors"), check: t("Check"), updates: t("Updates"), sql: "SQL", vio: t("Ask Vio") };

  return (
    <>
      <PageHeader
        title={t("Admin")}
        subtitle={t("Errors, updates and direct access to the database")}
        actions={
          <form action={lockAdmin}>
            <button className={buttonClass("secondary")}>{t("Lock")}</button>
          </form>
        }
      />
      <div className="mb-4 flex flex-wrap gap-1">
        {TABS.map((k) => (
          <Link key={k} href={`/admin?tab=${k}`} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm ${tab === k ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-200"}`}>
            {labels[k]}
            {k === "errors" && newCount > 0 && <span className="rounded-full bg-red-600 px-1.5 text-xs font-semibold text-white">{newCount}</span>}
          </Link>
        ))}
      </div>
      {tab === "errors" && <Errors t={t} errors={errors} isNew={isNew} newCount={newCount} all={sp.show === "all"} />}
      {tab === "check" && <Health t={t} />}
      {tab === "updates" && <Updates t={t} />}
      {tab === "sql" && <Sql t={t} />}
      {tab === "vio" && <VioAdmin t={t} when={(d) => when(t, d)} />}
    </>
  );
}

type ErrorRow = Awaited<ReturnType<typeof db.errorLog.findMany>>[number];

function Errors({ t, errors, isNew, newCount, all }: { t: T; errors: ErrorRow[]; isNew: (e: ErrorRow) => boolean; newCount: number; all: boolean }) {
  const shown = all ? errors : errors.filter(isNew);
  return (
    <Card
      padded={false}
      title={all ? t("All errors") : t("New errors")}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Link href={all ? "/admin?tab=errors" : "/admin?tab=errors&show=all"} className="text-sm text-brand-700 hover:underline">
            {all ? t("Show new only") : t("Show all ({n})", { n: errors.length })}
          </Link>
          {newCount > 0 && (
            <form action={markErrorsSeen}>
              <button className={buttonClass("secondary")}>{t("Mark all as seen")}</button>
            </form>
          )}
          {all && errors.length > newCount && (
            <form action={deleteSeenErrors}>
              <button className={buttonClass("danger")}>{t("Delete seen errors")}</button>
            </form>
          )}
        </div>
      }
    >
      <Table
        head={<tr><th>{t("Last time")}</th><th>{t("Error")}</th><th>{t("From")}</th><th className="num">{t("Times")}</th></tr>}
        empty={all ? t("No errors recorded.") : t("No new errors. Everything is running smoothly.")}
      >
        {shown.map((e) => (
          <tr key={e.id} className={isNew(e) ? "" : "opacity-60"}>
            <td className="whitespace-nowrap align-top text-slate-600">
              {when(t, e.lastAt)}
              {e.count > 1 && <div className="text-xs text-slate-400">{t("first {date}", { date: when(t, e.firstAt) })}</div>}
            </td>
            <td className="align-top" dir="ltr">
              <div className="line-clamp-3 font-medium text-slate-900" title={e.message}>{e.message}</div>
              {e.path && <div className="font-mono text-xs text-slate-500">{e.path}</div>}
              {(e.detail || e.message.length > 200) && (
                <details className="mt-1">
                  <summary className="cursor-pointer text-xs text-brand-700">{t("Details")}</summary>
                  <pre className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap break-all rounded bg-slate-50 p-2 font-mono text-[11px] text-slate-700">{e.message.length > 200 ? `${e.message}\n\n${e.detail ?? ""}` : e.detail}</pre>
                </details>
              )}
            </td>
            <td className="whitespace-nowrap align-top [overflow-wrap:normal]"><Badge color={e.source === "browser" ? "amber" : "red"}>{e.source === "browser" ? t("Browser") : t("Server")}</Badge></td>
            <td className="num align-top">{e.count}</td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}

const STATE = { ok: { color: "green", label: "OK", mark: "✓" }, warn: { color: "amber", label: "Look at this", mark: "!" }, fail: { color: "red", label: "Problem", mark: "✕" } } as const;

/** Is the database whole, does it have every table the system needs, does saving work, are backups recent. Run each time the tab opens. */
async function Health({ t }: { t: T }) {
  const checks = await runHealthCheck();
  const worst = checks.some((c) => c.state === "fail") ? "fail" : checks.some((c) => c.state === "warn") ? "warn" : "ok";
  return (
    <Card
      padded={false}
      title={worst === "ok" ? t("Everything checks out") : worst === "warn" ? t("Working, with something to look at") : t("There is a problem")}
      actions={<Link href="/admin?tab=check" className={buttonClass("secondary")}>{t("Check again")}</Link>}
    >
      <ul className="divide-y divide-slate-100">
        {checks.map((c) => (
          <li key={c.name} className="flex items-start gap-3 px-5 py-3 text-sm">
            <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${c.state === "ok" ? "bg-emerald-600" : c.state === "warn" ? "bg-amber-500" : "bg-red-600"}`}>{STATE[c.state].mark}</span>
            <div className="min-w-0 flex-1">
              <div className="font-medium text-slate-900">{t(c.name)}</div>
              <div className="text-slate-600">{t.message(c.detail)}</div>
            </div>
            <Badge color={STATE[c.state].color}>{t(STATE[c.state].label)}</Badge>
          </li>
        ))}
      </ul>
    </Card>
  );
}

async function Updates({ t }: { t: T }) {
  const [info, migrations, events, { changes, waiting }] = await Promise.all([
    systemInfo(),
    appliedMigrations(),
    db.systemEvent.findMany({ orderBy: { id: "desc" }, take: 30 }),
    recentChanges(),
  ]);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title={t("This copy")}>
        <dl className="grid grid-cols-2 gap-4">
          <Detail label={t("Runs")}>{t(info.where)}</Detail>
          <Detail label={t("Version")}><span dir="ltr">{info.version}</span></Detail>
          <Detail label={t("Started")}>{when(t, info.startedAt)}</Detail>
          <Detail label={t("Database")}>{`${info.database}${info.size !== null ? ` · ${size(info.size)}` : ""}`}</Detail>
          <Detail label={t("Database changes")}>{migrations[0] ? `${migrations.length} · ${t("latest: {name}", { name: migrationLabel(migrations[0].name) })}` : ""}</Detail>
          <Detail label="Node.js">{info.node}</Detail>
        </dl>
        {waiting !== null && (
          <p className={`mt-4 text-sm ${waiting ? "text-amber-700" : "text-emerald-700"}`}>
            {waiting ? t("{n} newer changes are merged but not running here yet. Railway deploys them in a few minutes.", { n: waiting }) : t("Up to date with the latest code.")}
          </p>
        )}
      </Card>

      <Card title={t("History")} padded={false}>
        <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto text-sm">
          {events.map((e) => (
            <li key={e.id} className="flex items-start gap-3 px-5 py-2">
              <span className="w-36 shrink-0 text-slate-500">{when(t, e.at)}</span>
              <Badge color={e.kind === "update" ? "green" : e.kind === "migration" ? "blue" : "gray"}>{t(e.kind === "update" ? "Update" : e.kind === "migration" ? "Database" : "Start")}</Badge>
              <span className="min-w-0 flex-1 text-slate-800" dir="ltr">{e.message}</span>
            </li>
          ))}
          {!events.length && <li className="px-5 py-6 text-center text-slate-500">{t("Nothing yet. Starts and updates are noted from now on.")}</li>}
        </ul>
      </Card>

      <Card title={t("Latest changes to the system")} padded={false} className="lg:col-span-2">
        <Table head={<tr><th>{t("Merged")}</th><th>{t("Change")}</th><th>{t("Here")}</th></tr>} empty={t("GitHub couldn't be reached, so the list of changes isn't available right now.")}>
          {changes.map((c) => (
            <tr key={c.number}>
              <td className="whitespace-nowrap text-slate-600">{when(t, c.mergedAt)}</td>
              <td dir="ltr">
                <a href={c.url} target="_blank" rel="noreferrer" className="text-slate-800 hover:text-brand-700 hover:underline">
                  #{c.number} {c.title}
                </a>
              </td>
              <td>{c.live === null ? "" : c.live ? <Badge color="green">{t("Running")}</Badge> : <Badge color="amber">{t("Not yet")}</Badge>}</td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card title={t("Database changes")} padded={false} className="lg:col-span-2">
        <Table head={<tr><th>{t("Applied")}</th><th>{t("Change")}</th></tr>} empty={t("No list of database changes here.")}>
          {migrations.slice(0, 15).map((m) => (
            <tr key={m.name}>
              <td className="whitespace-nowrap text-slate-600">{when(t, m.at)}</td>
              <td dir="ltr"><span className="text-slate-800">{migrationLabel(m.name)}</span> <span className="font-mono text-xs text-slate-400">{m.name.split("_")[0]}</span></td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}

async function Sql({ t }: { t: T }) {
  const [tables, history] = await Promise.all([listTables(), db.sqlLog.findMany({ orderBy: { id: "desc" }, take: 50 })]);
  return (
    <SqlConsole
      tables={tables}
      canWrite={isSqlite() && isDesktop()}
      maxRows={MAX_ROWS}
      history={history.map((h) => ({ id: h.id, at: when(t, h.at), userName: h.userName, sql: h.sql, write: h.write, rows: h.rows, ms: h.ms, error: h.error, backup: h.backup }))}
    />
  );
}
