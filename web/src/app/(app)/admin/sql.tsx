"use client";

import { startTransition, useActionState, useRef, useState } from "react";
import { Play } from "lucide-react";
import { buttonClass } from "@/components/ui";
import { useT } from "@/i18n/client";
import { runQuery, type SqlState } from "./actions";

type Table = { name: string; rows: number };
type HistoryRow = { id: number; at: string; userName: string; sql: string; write: boolean; rows: number | null; ms: number | null; error: string | null; backup: string | null };

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** The SQL screen: the tables down the side, the query box, its result, and every query run before. */
export function SqlConsole({ tables, history, canWrite, maxRows }: { tables: Table[]; history: HistoryRow[]; canWrite: boolean; maxRows: number }) {
  const t = useT();
  const [state, action, pending] = useActionState<SqlState, FormData>(runQuery, undefined);
  const [sql, setSql] = useState("");
  const [write, setWrite] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const use = (text: string) => {
    setSql(text);
    box.current?.focus();
  };
  const submit = () => {
    if (!form.current) return;
    const fd = new FormData(form.current);
    if (fd.get("write") === "on" && !window.confirm(t("Run this with changes allowed? A backup is made first."))) return;
    startTransition(() => action(fd));
  };
  const r = state?.result;

  return (
    <div className="grid gap-4 lg:grid-cols-[14rem_1fr]">
      <aside className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm lg:max-h-[34rem] lg:overflow-y-auto">
        <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{t("Tables")}</div>
        <ul className="space-y-0.5 text-sm" dir="ltr">
          {tables.map((tb) => (
            <li key={tb.name}>
              <button type="button" onClick={() => use(`SELECT * FROM ${quote(tb.name)} ORDER BY 1 DESC LIMIT 100;`)} className="flex w-full items-center justify-between gap-2 rounded px-1.5 py-0.5 text-start hover:bg-slate-50" title={t("Show its newest rows")}>
                <span className="truncate font-mono text-xs text-slate-800">{tb.name}</span>
                <span className="num text-xs text-slate-400">{tb.rows}</span>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <div className="min-w-0 space-y-4">
        <form
          ref={form}
          className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <textarea
            ref={box}
            name="sql"
            value={sql}
            onChange={(e) => setSql(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                submit();
              }
            }}
            dir="ltr"
            rows={8}
            spellCheck={false}
            placeholder={'SELECT number, date FROM "Invoice" ORDER BY id DESC LIMIT 20;'}
            className="block w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-sm text-slate-900 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
          />
          <div className="flex flex-wrap items-end gap-3">
            <button type="submit" disabled={pending || !sql.trim()} className={buttonClass(write ? "danger" : "primary")}>
              <Play className="h-4 w-4" /> {pending ? t("Running…") : t("Run")}
            </button>
            <span className="text-xs text-slate-500">Ctrl + Enter</span>
            <label className={`ms-auto flex items-center gap-2 text-sm ${canWrite ? "text-slate-700" : "text-slate-400"}`}>
              <input type="checkbox" name="write" checked={write} disabled={!canWrite} onChange={(e) => setWrite(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
              {t("Allow changes")}
            </label>
            {write && (
              <input
                type="password"
                name="password"
                required
                autoComplete="current-password"
                placeholder={t("Admin page password")}
                dir="ltr"
                className="w-48 rounded-lg border border-red-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500/20"
              />
            )}
          </div>
          <p className="text-xs text-slate-500">
            {write
              ? t("Changes are on. A backup of the whole database is made just before, and the run is undone completely if any statement fails.")
              : canWrite
                ? t("Read only: nothing you run can change data. To change data, tick Allow changes and enter the admin page password again.")
                : t("Read only. Changes can only be made online and in the Windows app, where a backup is made first.")}
          </p>
        </form>

        {state?.error && (
          <div role="alert" className="whitespace-pre-wrap rounded-lg border border-red-200 bg-red-50 px-3 py-2 font-mono text-sm text-red-800" dir="ltr">
            {t.message(state.error)}
          </div>
        )}
        {r && (
          <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap gap-x-4 gap-y-1 border-b border-slate-100 px-4 py-2 text-xs text-slate-600">
              {r.changed !== null && <span className="font-medium text-red-700">{t("{n} rows changed", { n: r.changed })}</span>}
              <span>{t("{n} rows", { n: r.rowCount })}{r.rowCount > maxRows ? ` · ${t("showing the first {n}", { n: maxRows })}` : ""}</span>
              <span>{r.ms} ms</span>
              {r.backup && <span>{t("Backup made first: {name}", { name: r.backup })}</span>}
            </div>
            {r.columns.length > 0 ? (
              <div className="max-h-[32rem] overflow-auto" dir="ltr">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50 text-slate-600">
                    <tr>{r.columns.map((c) => <th key={c} className="whitespace-nowrap border-b border-slate-200 px-2 py-1.5 text-start font-medium">{c}</th>)}</tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    {r.rows.map((row, i) => (
                      <tr key={i} className="hover:bg-slate-50">
                        {row.map((v, j) => (
                          <td key={j} className="max-w-[24rem] truncate whitespace-nowrap px-2 py-1 text-slate-800" title={v === null ? "" : String(v)}>
                            {v === null ? <span className="text-slate-400">NULL</span> : String(v)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="px-4 py-6 text-center text-sm text-slate-500">{r.changed !== null ? t("Done.") : t("No rows.")}</div>
            )}
          </section>
        )}

        <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <h2 className="border-b border-slate-100 px-4 py-2 text-sm font-semibold text-slate-800">{t("SQL history")}</h2>
          {history.length ? (
            <ul className="divide-y divide-slate-100">
              {history.map((h) => (
                <li key={h.id} className="flex items-start gap-3 px-4 py-2 text-xs">
                  <div className="w-36 shrink-0 text-slate-500">
                    <div>{h.at}</div>
                    <div>{h.userName}</div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <pre className="max-h-24 overflow-hidden whitespace-pre-wrap break-all font-mono text-slate-800" dir="ltr">{h.sql}</pre>
                    <div className="mt-0.5 flex flex-wrap gap-x-3 text-slate-500">
                      {h.write && <span className="font-medium text-red-700">{t("Changes allowed")}</span>}
                      {h.error ? <span className="text-red-700">{t.message(h.error)}</span> : h.rows !== null && <span>{t("{n} rows", { n: h.rows })}</span>}
                      {h.ms !== null && <span>{h.ms} ms</span>}
                      {h.backup && <span>{t("Backup: {name}", { name: h.backup })}</span>}
                    </div>
                  </div>
                  <button type="button" onClick={() => use(h.sql)} className="shrink-0 text-brand-700 hover:underline">
                    {t("Use again")}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="px-4 py-6 text-center text-sm text-slate-500">{t("Nothing run yet.")}</div>
          )}
        </section>
      </div>
    </div>
  );
}
