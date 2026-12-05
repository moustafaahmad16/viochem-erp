import { getT } from "@/i18n/server";

/** Where the person is in ordering: choose who to buy from, then review the orders before making them. */
export async function OrderSteps({ step }: { step: 1 | 2 }) {
  const t = await getT();
  const steps = [t("Choose suppliers"), t("Review and confirm")];
  return (
    <ol className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      {steps.map((label, i) => {
        const n = i + 1;
        const current = n === step;
        return (
          <li key={n} className={`flex items-center gap-1.5 ${current ? "font-semibold text-brand-700" : "text-slate-500"}`} aria-current={current ? "step" : undefined}>
            <span className={`flex size-5 items-center justify-center rounded-full text-[11px] ${current ? "bg-brand-600 text-white" : n < step ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{n < step ? "✓" : n}</span>
            {label}
            {n < steps.length && <span className="ms-1.5 text-slate-300" aria-hidden>—</span>}
          </li>
        );
      })}
    </ol>
  );
}
