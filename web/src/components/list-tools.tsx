"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useT } from "@/i18n/client";

/**
 * The search box above a list. What is typed goes in the address (?q=…) next to the other filters,
 * a moment after the typing stops, and the list starts again from its first page.
 */
export function ListSearch({ placeholder }: { placeholder: string }) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const current = params.get("q") ?? "";
  const [text, setText] = useState(current);
  const [seen, setSeen] = useState(current);
  const [sent, setSent] = useState(current);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Back and forward in the browser, or a filter link, change the address: the box follows it.
  // A change that is only this box's own search arriving leaves alone what is being typed.
  if (seen !== current) {
    setSeen(current);
    if (current !== sent) setText(current);
  }
  useEffect(() => () => clearTimeout(timer.current), []);

  const go = (value: string) => {
    clearTimeout(timer.current);
    setSent(value.trim());
    const next = new URLSearchParams(params);
    if (value.trim()) next.set("q", value.trim());
    else next.delete("q");
    next.delete("page");
    const q = next.toString();
    router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
  };

  return (
    <form
      role="search"
      className="relative w-full sm:w-96"
      onSubmit={(e) => {
        e.preventDefault();
        go(text);
      }}
    >
      <svg aria-hidden viewBox="0 0 20 20" className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="9" cy="9" r="6" />
        <path d="m14 14 4 4" strokeLinecap="round" />
      </svg>
      <input
        type="search"
        name="q"
        value={text}
        aria-label={t("Search")}
        placeholder={placeholder}
        autoComplete="off"
        onChange={(e) => {
          const value = e.target.value;
          setText(value);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => go(value), 400);
        }}
        className="w-full rounded-lg border border-slate-300 bg-white py-2 pe-3 ps-9 text-sm placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
      />
    </form>
  );
}

/**
 * Which page numbers to offer: the first, the last, and two either side of this one, with gaps
 * as null. A gap of only one page shows that page instead of "…".
 */
export function pageNumbers(page: number, pages: number): (number | null)[] {
  const keep = new Set([1, pages, page - 2, page - 1, page, page + 1, page + 2].filter((n) => n >= 1 && n <= pages));
  const sorted = [...keep].sort((a, b) => a - b);
  const out: (number | null)[] = [];
  sorted.forEach((n, i) => {
    if (i > 0 && n - sorted[i - 1] === 2) out.push(n - 1);
    else if (i > 0 && n - sorted[i - 1] > 2) out.push(null);
    out.push(n);
  });
  return out;
}

/** Under a list: "Showing 51–100 of 458" and the pages, keeping every filter and the search. */
export function Pager({ total, page, size }: { total: number; page: number; size: number }) {
  const t = useT();
  const pathname = usePathname();
  const params = useSearchParams();
  if (total === 0) return null;
  const pages = Math.max(1, Math.ceil(total / size));
  const href = (n: number) => {
    const next = new URLSearchParams(params);
    if (n > 1) next.set("page", String(n));
    else next.delete("page");
    const q = next.toString();
    return q ? `${pathname}?${q}` : pathname;
  };
  const from = Math.min(total, (page - 1) * size + 1);
  const to = Math.min(total, page * size);
  const link = "inline-flex min-w-9 items-center justify-center rounded-md px-2.5 py-1.5 text-sm";
  return (
    <nav aria-label={t("Pages")} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-sm text-slate-600">
      <span>{page > pages ? t("{total} in all", { total }) : t("Showing {from}–{to} of {total}", { from, to, total })}</span>
      {pages > 1 && (
        <div className="flex flex-wrap items-center gap-1">
          {page > 1 ? (
            <Link href={href(Math.min(page - 1, pages))} className={`${link} text-brand-700 hover:bg-slate-100`}>
              <span aria-hidden className="inline-block rtl:rotate-180">‹</span>&nbsp;{t("Previous")}
            </Link>
          ) : (
            <span className={`${link} text-slate-300`}>
              <span aria-hidden className="inline-block rtl:rotate-180">‹</span>&nbsp;{t("Previous")}
            </span>
          )}
          {pageNumbers(Math.min(page, pages), pages).map((n, i) =>
            n === null ? (
              <span key={`gap${i}`} className="px-1 text-slate-400">…</span>
            ) : n === page ? (
              <span key={n} aria-current="page" className={`${link} bg-slate-900 font-medium text-white`}>{n}</span>
            ) : (
              <Link key={n} href={href(n)} className={`${link} text-slate-700 hover:bg-slate-100`}>{n}</Link>
            ),
          )}
          {page < pages ? (
            <Link href={href(page + 1)} className={`${link} text-brand-700 hover:bg-slate-100`}>
              {t("Next")}&nbsp;<span aria-hidden className="inline-block rtl:rotate-180">›</span>
            </Link>
          ) : (
            <span className={`${link} text-slate-300`}>
              {t("Next")}&nbsp;<span aria-hidden className="inline-block rtl:rotate-180">›</span>
            </span>
          )}
        </div>
      )}
    </nav>
  );
}
