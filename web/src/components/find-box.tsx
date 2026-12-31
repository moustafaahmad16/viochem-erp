"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Search } from "lucide-react";
import { useT } from "@/i18n/client";
import { find } from "@/app/(app)/find-actions";
import type { FindGroup } from "@/lib/services/find";
import { prepare, score } from "@/lib/search";
import { SECTIONS } from "./nav";

/**
 * The "Find anything" box: one place to look up a customer, supplier, product (by name, code or
 * CAS number), any document or batch by its number, or a page of the app. Opens with Ctrl+K (⌘K
 * on a Mac) or the search button at the top of every page.
 */
export function FindBox({ compact = false, chemicals = true }: { compact?: boolean; /** Whether products are found by CAS number, or by brand and model. */ chemicals?: boolean }) {
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [groups, setGroups] = useState<FindGroup[]>([]);
  const [active, setActive] = useState(0);
  const [pending, start] = useTransition();
  const asked = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const box = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);

  // Pages of the app whose name fits, in the language on screen.
  const pages: FindGroup = {
    title: "Pages",
    hits: text.trim()
      ? SECTIONS.flatMap((s) => s.links)
          .filter((l) => score(prepare({ label: t(l.label), keywords: l.label }), text) !== null)
          .slice(0, 4)
          .map((l) => ({ href: l.href, label: t(l.label) }))
      : [],
  };
  const all = [...(pages.hits.length ? [pages] : []), ...groups];
  const flat = all.flatMap((g) => g.hits);

  const ask = (value: string) => {
    setText(value);
    setActive(0);
    clearTimeout(timer.current);
    if (!value.trim()) {
      setGroups([]);
      return;
    }
    timer.current = setTimeout(() => {
      asked.current = value;
      start(async () => {
        const found = await find(value);
        if (asked.current === value) setGroups(found);
      });
    }, 200);
  };

  const close = () => {
    setOpen(false);
    setText("");
    setGroups([]);
  };
  const go = (href: string) => {
    close();
    router.push(href);
  };

  let n = -1;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t("Find anything")}
        className={compact ? "rounded-md border border-slate-300 p-1.5 text-slate-600" : "mb-1.5 flex w-64 shrink-0 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-400 hover:border-slate-400"}
      >
        <Search className="h-4 w-4" />
        {!compact && (
          <>
            <span className="flex-1 text-start">{t("Find anything…")}</span>
            <kbd className="rounded border border-slate-200 px-1.5 text-xs text-slate-400" dir="ltr">Ctrl K</kbd>
          </>
        )}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/30 p-4 pt-[10vh]" onMouseDown={(e) => e.target === e.currentTarget && close()}>
          <div role="dialog" aria-modal aria-label={t("Find anything")} className="w-full max-w-xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center gap-2 border-b border-slate-100 px-4">
              <Search className="h-4 w-4 shrink-0 text-slate-400" />
              <input
                ref={box}
                autoFocus
                value={text}
                onChange={(e) => ask(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") close();
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setActive((a) => Math.min(a + 1, flat.length - 1));
                  }
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setActive((a) => Math.max(a - 1, 0));
                  }
                  if (e.key === "Enter" && flat[active]) go(flat[active].href);
                }}
                placeholder={chemicals ? t("Customer, product, CAS number, invoice number…") : t("Customer, product, model, invoice number…")}
                aria-label={t("Find anything")}
                className="w-full py-3.5 text-base outline-none"
              />
              {pending && <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-slate-200 border-t-brand-600" aria-hidden />}
              <kbd className="shrink-0 rounded border border-slate-200 px-1.5 text-xs text-slate-400">Esc</kbd>
            </div>
            <div className="max-h-[60vh] overflow-y-auto py-2">
              {!text.trim() && <p className="px-4 py-6 text-center text-sm text-slate-500">{chemicals ? t("Type a name, a product, a CAS number or any document number.") : t("Type a name, a product, a model or any document number.")}</p>}
              {text.trim() && !pending && all.length === 0 && <p className="px-4 py-6 text-center text-sm text-slate-500">{t("Nothing matches “{text}”.", { text })}</p>}
              {all.map((g) => (
                <div key={g.title} className="py-1">
                  <div className="px-4 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{t(g.title)}</div>
                  {g.hits.map((h) => {
                    n += 1;
                    const i = n;
                    return (
                      <button
                        key={h.href}
                        type="button"
                        onMouseEnter={() => setActive(i)}
                        onClick={() => go(h.href)}
                        className={`flex w-full items-baseline justify-between gap-3 px-4 py-2 text-start text-sm ${i === active ? "bg-brand-50" : ""}`}
                      >
                        <span className="font-medium text-slate-900">{/^DRAFT-(\d+)$/.test(h.label) ? t("Draft {id}", { id: h.label.slice(6) }) : h.label}</span>
                        {h.detail && <span className="truncate text-xs text-slate-500">{h.detail}</span>}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
