import type { ReactNode } from "react";

/**
 * Where a document is on its way, as steps across the top of its page: done steps ticked, the
 * current one filled in, the rest dashed. The same look as a shipment's steps.
 */
export function Steps({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="mb-6 grid gap-1 text-sm" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
      {steps.map((s, i) => (
        <li
          key={s}
          aria-current={i === current ? "step" : undefined}
          className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-2 text-center leading-tight ${
            i === current ? "bg-brand-600 font-semibold text-white" : i < current ? "bg-brand-50 text-brand-700" : "border border-dashed border-slate-300 text-slate-400"
          }`}
        >
          {i < current && <span aria-hidden>✓</span>}
          {s}
        </li>
      ))}
    </ol>
  );
}

/** The one thing to do next on a document, in a card that stands out from the rest. */
export function NextStep({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border-2 border-accent-500 bg-white shadow-sm">
      <h2 className="border-b border-accent-100 px-5 py-3 text-sm font-semibold text-slate-900">{title}</h2>
      <div className="p-5">{children}</div>
    </section>
  );
}

/** Less common actions, folded away until asked for. */
export function MoreOptions({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="group rounded-xl border border-slate-200 bg-white shadow-sm">
      <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-3 text-sm font-semibold text-slate-800 [&::-webkit-details-marker]:hidden">
        {label}
        <span aria-hidden className="text-slate-400 transition group-open:rotate-180">▾</span>
      </summary>
      <div className="space-y-6 border-t border-slate-100 p-5">{children}</div>
    </details>
  );
}

/** A titled part inside MoreOptions. */
export function Option({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="border-b border-slate-100 pb-6 last:border-0 last:pb-0">
      <h3 className="mb-2 text-sm font-semibold text-slate-800">{title}</h3>
      {children}
    </div>
  );
}
