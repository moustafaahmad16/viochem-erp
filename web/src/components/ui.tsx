import Link from "next/link";
import { BackLink } from "./back-link";
import type { ReactNode } from "react";
import { Tr } from "@/i18n/switch";

export function PageHeader({ title, subtitle, actions, back }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; back?: { href: string; label: string } }) {
  return (
    <div className="mb-6">
      {back && <BackLink href={back.href} label={back.label} />}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
          {subtitle && <div className="mt-1 text-sm text-slate-500">{subtitle}</div>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </div>
  );
}

export function Card({ title, actions, children, className = "", padded = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; padded?: boolean }) {
  return (
    <section className={`rounded-xl border border-slate-200 bg-white shadow-sm ${className}`}>
      {(title || actions) && (
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-5 py-3">
          <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
          {actions}
        </div>
      )}
      <div className={padded ? "p-5" : ""}>{children}</div>
    </section>
  );
}

export function Stat({ label, value, hint, tone = "default" }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "default" | "good" | "warn" }) {
  const color = tone === "good" ? "text-emerald-700" : tone === "warn" ? "text-amber-700" : "text-slate-900";
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="text-sm text-slate-500">{label}</div>
      <div className={`num mt-1 text-start text-2xl font-semibold ${color}`}>{value}</div>
      {hint && <div className="mt-1 text-xs text-slate-500">{hint}</div>}
    </div>
  );
}

export function ButtonLink({ href, children, variant = "primary" }: { href: string; children: ReactNode; variant?: "primary" | "secondary" }) {
  return (
    <Link href={href} className={buttonClass(variant)}>
      {children}
    </Link>
  );
}

export function buttonClass(variant: "primary" | "secondary" | "danger" = "primary") {
  const base = "inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50";
  if (variant === "secondary") return `${base} border border-slate-300 bg-white text-slate-800 hover:bg-slate-50`;
  if (variant === "danger") return `${base} border border-red-200 bg-white text-red-700 hover:bg-red-50`;
  return `${base} bg-brand-600 text-white shadow-sm hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500`;
}

const BADGE = {
  gray: "bg-slate-100 text-slate-700",
  green: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
  blue: "bg-brand-50 text-brand-700 ring-brand-600/20",
  amber: "bg-amber-50 text-amber-800 ring-amber-600/20",
  red: "bg-red-50 text-red-700 ring-red-600/20",
};

export function Badge({ children, color = "gray" }: { children: ReactNode; color?: keyof typeof BADGE }) {
  return <span data-badge className={`inline-flex max-w-full items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ring-transparent ${BADGE[color]}`}>{children}</span>;
}

/**
 * A list table. It always fits the page: long text wraps inside its cell (numbers stay on one
 * line), so there is never a sideways scroll. Its column titles stay at the top while the page
 * scrolls. On a phone each row becomes a card, with each value labelled by its column title
 * (see table[data-cards] in globals.css and CardLabels).
 */
export function Table({ head, children, empty, footer }: { head: ReactNode; children: ReactNode; empty?: ReactNode; footer?: ReactNode }) {
  const hasRows = Array.isArray(children) ? children.length > 0 : Boolean(children);
  return (
    <div>
      <table data-cards className="w-full text-sm">
        <thead className="sticky top-[var(--sticky-top,0px)] z-10 bg-slate-50 text-start text-xs font-medium uppercase tracking-wide text-slate-500 shadow-[inset_0_-1px_0_var(--color-slate-200)] [&_th]:px-3 [&_th]:py-2.5 [&_th]:font-medium">
          {head}
        </thead>
        <tbody className="divide-y divide-slate-100 [&_td]:px-3 [&_td]:py-3 [&_td]:[overflow-wrap:anywhere]">{children}</tbody>
        {footer && <tfoot className="border-t border-slate-200 bg-slate-50 font-semibold [&_td]:px-3 [&_td]:py-3">{footer}</tfoot>}
      </table>
      {!hasRows && <div className="px-4 py-10 text-center text-sm text-slate-500">{empty ?? <Tr>Nothing here yet.</Tr>}</div>}
    </div>
  );
}

export function RowLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="font-medium text-brand-700 hover:underline">
      {children}
    </Link>
  );
}

/** A quiet link for a name in a table, such as the customer on an invoice row. */
export function NameLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="text-slate-700 hover:text-brand-700 hover:underline">
      {children}
    </Link>
  );
}

export function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-sm text-slate-900">{children || <span className="text-slate-400">—</span>}</dd>
    </div>
  );
}

/**
 * A small "i" beside something, that opens a short explanation on hover, on keyboard focus or on a
 * tap. Plain CSS, so it works on server-rendered pages. Keep it outside a <label>, or a tap on it
 * would also pick what the label is for.
 */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="group/tip relative inline-flex">
      <button
        type="button"
        aria-label={label}
        className="inline-flex size-5 items-center justify-center rounded-full border border-slate-300 bg-white text-[11px] font-semibold text-slate-500 hover:border-brand-400 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-300"
      >
        i
      </button>
      <span
        role="tooltip"
        className="invisible absolute start-0 top-full z-20 mt-1.5 w-72 rounded-lg border border-slate-200 bg-white p-3 text-start text-xs leading-relaxed text-slate-700 opacity-0 shadow-lg transition-opacity group-focus-within/tip:visible group-focus-within/tip:opacity-100 group-hover/tip:visible group-hover/tip:opacity-100"
      >
        {children}
      </span>
    </span>
  );
}
