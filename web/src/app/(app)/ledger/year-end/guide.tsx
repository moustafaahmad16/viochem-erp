"use client";

import { useRef, useState } from "react";
import { BookOpenCheck } from "lucide-react";
import { useT } from "@/i18n/client";

/**
 * Closing the year, step by step, in a pop-up: what to do and when, from the last weeks of the
 * year until it is locked. The texts are in English with their Arabic in the dictionary.
 */
const STEPS: { when: string; who: "you" | "system"; title: string; points: string[] }[] = [
  {
    when: "Before 31 December",
    who: "you",
    title: "Finish the year's work",
    points: [
      "Post every invoice and credit note of the year; delete drafts that won't go out.",
      "Invoice every delivery note whose goods left this year.",
      "Receive the shipments that have arrived, and record every payment, expense and cheque on its real date.",
      "Work through the \"Checked by the system\" list on this page until every line is green.",
    ],
  },
  {
    when: "On 31 December",
    who: "you",
    title: "Count and match",
    points: [
      "Count the stock at the end of the day, and adjust any batch that differs.",
      "Count the cash in each cash box, and keep each bank's statement for 31 December.",
      "Keep working as usual: anything dated 31 December still belongs to this year.",
    ],
  },
  {
    when: "1 January",
    who: "system",
    title: "The system books the closing entry",
    points: [
      "Dated 31 December, it closes every income and expense account into retained earnings (3200).",
      "The new year starts with income and expenses at zero, and every other balance carried forward.",
      "Nothing to press. It shows in the journal and on this page.",
    ],
  },
  {
    when: "Early January",
    who: "you",
    title: "Review with the accountant",
    points: [
      "Match each bank and cash balance on this page with its statement.",
      "Book the year-end entries the system can't know, dated 31 December: costs not billed yet, income tax, and anything else the accountant asks for.",
      "File December's VAT return.",
      "Check that the marks under \"How you'll know it worked\" are green.",
    ],
  },
  {
    when: "After the accountant approves",
    who: "you",
    title: "Lock the year",
    points: [
      "Press \"Lock\" on this page. Nothing dated in the year can then be added, changed or removed.",
      "A mistake found later is corrected in the new year, with a credit note or a journal entry.",
      "To change something in a locked year, an admin unlocks it from the chart of accounts.",
    ],
  },
];

export function YearEndGuide() {
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState(0);
  const s = STEPS[step];
  const open = () => {
    setStep(0);
    dialog.current?.showModal();
  };

  return (
    <>
      <button type="button" onClick={open} className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50">
        <BookOpenCheck className="size-4" aria-hidden />
        {t("Step-by-step guide")}
      </button>
      <dialog
        ref={dialog}
        dir={t.dir}
        aria-labelledby="year-end-guide-title"
        onClick={(e) => e.target === dialog.current && dialog.current.close()}
        className="m-auto w-[min(40rem,calc(100vw-2rem))] rounded-xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-900/40"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-3">
          <div>
            <h2 id="year-end-guide-title" className="text-base font-semibold">{t("Closing the year, step by step")}</h2>
            <p className="text-xs text-slate-500">{t("Close after 31 December, not before: work as usual until the year ends.")}</p>
          </div>
          <button type="button" onClick={() => dialog.current?.close()} aria-label={t("Close")} className="rounded-md px-2 text-xl leading-none text-slate-400 hover:bg-slate-100 hover:text-slate-700">×</button>
        </div>

        <ol className="flex gap-1 px-5 pt-4" aria-label={t("Steps")}>
          {STEPS.map((x, i) => (
            <li key={x.title} className="flex-1">
              <button
                type="button"
                onClick={() => setStep(i)}
                aria-current={i === step ? "step" : undefined}
                aria-label={`${i + 1}. ${t(x.title)}`}
                className={`h-1.5 w-full rounded-full ${i <= step ? "bg-brand-600" : "bg-slate-200"}`}
              />
            </li>
          ))}
        </ol>

        <div className="min-h-72 px-5 py-4">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium text-slate-500">{t("Step {n} of {total}", { n: step + 1, total: STEPS.length })}</span>
            <span className="rounded-full bg-brand-50 px-2 py-0.5 font-medium text-brand-700">{t(s.when)}</span>
            <span className={`rounded-full px-2 py-0.5 font-medium ${s.who === "system" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}>{s.who === "system" ? t("Automatic") : t("You do this")}</span>
          </div>
          <h3 className="mt-3 text-lg font-semibold">{t(s.title)}</h3>
          <ul className="mt-3 space-y-2 text-sm text-slate-700">
            {s.points.map((p) => (
              <li key={p} className="flex gap-2">
                <span className="mt-2 size-1.5 shrink-0 rounded-full bg-brand-500" aria-hidden />
                <span>{t(p)}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-5 py-3">
          <button type="button" onClick={() => setStep(step - 1)} disabled={step === 0} className="rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:invisible">
            {t("Back")}
          </button>
          {step < STEPS.length - 1 ? (
            <button type="button" onClick={() => setStep(step + 1)} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">{t("Next")}</button>
          ) : (
            <button type="button" onClick={() => dialog.current?.close()} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">{t("Done")}</button>
          )}
        </div>
      </dialog>
    </>
  );
}
