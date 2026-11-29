"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Download, FileStack, Printer, X } from "lucide-react";
import { buttonClass } from "@/components/ui";
import { useT } from "@/i18n/client";

/**
 * Ticking documents in a list to print or download them together. Wrap the list in
 * <BulkPrint kind="invoices">, put <SelectAllBox ids={…}> in the header row and <SelectBox id={…}>
 * at the start of each row. The kind is one of the documents in src/app/print/_docs/registry.ts.
 */
type Selection = { selected: number[]; toggle: (id: number, on: boolean) => void; setAll: (ids: number[], on: boolean) => void };

const Ctx = createContext<Selection | null>(null);

const MAX = 100;

export function BulkPrint({ kind, children }: { kind: string; children: ReactNode }) {
  const [selected, setSelected] = useState<number[]>([]);
  const toggle = (id: number, on: boolean) => setSelected((s) => (on ? (s.includes(id) ? s : [...s, id]) : s.filter((x) => x !== id)));
  const setAll = (ids: number[], on: boolean) => setSelected((s) => (on ? [...s, ...ids.filter((id) => !s.includes(id))] : s.filter((x) => !ids.includes(x))));
  return (
    <Ctx.Provider value={{ selected, toggle, setAll }}>
      {children}
      {selected.length > 0 && (
        <>
          {/* Room below the list, so the bar never hides its last rows. */}
          <div className="h-20" />
          <BulkBar kind={kind} selected={selected} clear={() => setSelected([])} />
        </>
      )}
    </Ctx.Provider>
  );
}

const boxClass = "h-4 w-4 cursor-pointer rounded border-slate-300 accent-brand-600 disabled:cursor-not-allowed disabled:opacity-30";

/** A row's box. `disabled` is why it can't be printed (shown on hover), or false when it can. */
export function SelectBox({ id, disabled = false, label }: { id: number; disabled?: string | false; label?: string }) {
  const t = useT();
  const sel = useContext(Ctx);
  if (!sel) return null;
  return (
    <input
      type="checkbox"
      className={boxClass}
      disabled={!!disabled}
      checked={!disabled && sel.selected.includes(id)}
      onChange={(e) => sel.toggle(id, e.target.checked)}
      aria-label={label ? `${t("Select")} ${label}` : t("Select")}
      title={disabled || undefined}
    />
  );
}

export function SelectAllBox({ ids }: { ids: number[] }) {
  const t = useT();
  const sel = useContext(Ctx);
  if (!sel) return null;
  const all = ids.length > 0 && ids.every((id) => sel.selected.includes(id));
  const some = !all && ids.some((id) => sel.selected.includes(id));
  return (
    <input
      type="checkbox"
      className={boxClass}
      disabled={ids.length === 0}
      checked={all}
      ref={(el) => {
        if (el) el.indeterminate = some;
      }}
      onChange={(e) => sel.setAll(ids, e.target.checked)}
      aria-label={t("Select all")}
    />
  );
}

/** Along the bottom of the screen while something is ticked. */
function BulkBar({ kind, selected, clear }: { kind: string; selected: number[]; clear: () => void }) {
  const t = useT();
  const router = useRouter();
  const [busy, setBusy] = useState<"" | "one" | "separate">("");
  const [error, setError] = useState("");
  const tooMany = selected.length > MAX;
  const ids = selected.join(",");

  async function download(mode: "one" | "separate") {
    setBusy(mode);
    setError("");
    try {
      const res = await fetch(`/print/bulk/${kind}/pdf?ids=${ids}&mode=${mode}`);
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(t.message(body?.error ?? "The PDF couldn't be made. Try again, or use Print and save as PDF."));
        return;
      }
      const name = /filename\*=UTF-8''([^;]+)/.exec(res.headers.get("Content-Disposition") ?? "")?.[1];
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = name ? decodeURIComponent(name) : `${kind}.${mode === "one" ? "pdf" : "zip"}`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setError(t("The PDF couldn't be made. Try again, or use Print and save as PDF."));
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4 print:hidden">
      <div role="toolbar" aria-label={t("Selected documents")} className="pointer-events-auto flex max-w-full flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-xl">
        <span className="px-1 text-sm font-medium text-slate-800">{t("{count} selected", { count: selected.length })}</span>
        <button type="button" onClick={clear} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" title={t("Clear selection")} aria-label={t("Clear selection")}>
          <X className="h-4 w-4" />
        </button>
        <span className="mx-1 hidden h-6 w-px bg-slate-200 sm:block" />
        {tooMany ? (
          <span className="text-sm text-amber-700">{t("Choose up to {max} at a time.", { max: MAX })}</span>
        ) : (
          <>
            <button type="button" onClick={() => router.push(`/print/bulk/${kind}?ids=${ids}`)} className={buttonClass("secondary")}>
              <Printer className="h-4 w-4" /> {t("Print")}
            </button>
            <button type="button" disabled={!!busy} onClick={() => download("one")} className={buttonClass()} title={t("All of them in one PDF file, each on its own page")}>
              <FileStack className="h-4 w-4" /> {busy === "one" ? t("Making PDF…") : t("One PDF")}
            </button>
            {selected.length > 1 && (
              <button type="button" disabled={!!busy} onClick={() => download("separate")} className={buttonClass("secondary")} title={t("A PDF file for each, together in a zip")}>
                <Download className="h-4 w-4" /> {busy === "separate" ? t("Making PDFs…") : t("Separate PDFs")}
              </button>
            )}
          </>
        )}
        {error && <p className="basis-full px-1 text-sm text-red-700">{error}</p>}
      </div>
    </div>
  );
}
