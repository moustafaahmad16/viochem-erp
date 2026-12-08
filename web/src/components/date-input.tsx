"use client";

import { useEffect, useRef, useState } from "react";
import { useLang, useT } from "@/i18n/client";
import { MONTHS } from "@/i18n/core";
import { addDays, today } from "@/lib/dates";
import { isoDate, parseTypedDate } from "@/lib/typed-date";

const WEEKDAYS = {
  en: ["Sa", "Su", "Mo", "Tu", "We", "Th", "Fr"],
  ar: ["سبت", "أحد", "إثنين", "ثلاثاء", "أربعاء", "خميس", "جمعة"],
};

const iso = (d: Date) => d.toISOString().slice(0, 10);
const fromIso = (s: string) => new Date(`${s}T00:00:00Z`);

export type DateInputProps = {
  name: string;
  id?: string;
  defaultValue?: string;
  required?: boolean;
  disabled?: boolean;
  /** Today and Yesterday buttons beside the box. */
  quick?: boolean;
  /** For a filter bar: a narrower box. */
  compact?: boolean;
  onChange?: (value: string) => void;
  "aria-describedby"?: string;
};

/**
 * A date box that always shows and takes dates as "07 Dec 2026", whatever the computer's own
 * date order is. It also takes what people type ("7/12", "7 dec", "٧ ديسمبر"), reading the day
 * first, and has a calendar that starts on Saturday. The form gets the day as YYYY-MM-DD.
 */
export function DateInput({ name, id, defaultValue = "", required, disabled, quick = false, compact = false, onChange, ...rest }: DateInputProps) {
  const t = useT();
  const lang = useLang();
  const [value, setValue] = useState(defaultValue);
  const [text, setText] = useState(defaultValue ? t.date(fromIso(defaultValue)) : "");
  const [bad, setBad] = useState(false);
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => (defaultValue ? fromIso(defaultValue) : today()));
  const box = useRef<HTMLInputElement>(null);
  const wrap = useRef<HTMLDivElement>(null);

  const choose = (v: string) => {
    setValue(v);
    setText(v ? t.date(fromIso(v)) : "");
    setBad(false);
    box.current?.setCustomValidity("");
    if (v) setMonth(fromIso(v));
    onChange?.(v);
  };

  const read = () => {
    if (!text.trim()) return choose("");
    const v = parseTypedDate(text, today());
    if (v) return choose(v);
    setBad(true);
    setValue("");
    box.current?.setCustomValidity(t("Write the date like 07 Dec 2026"));
  };

  // A form that is reset (after saving) puts the box back to where it started.
  useEffect(() => {
    const form = box.current?.form;
    if (!form) return;
    const reset = () => {
      setValue(defaultValue);
      setText(defaultValue ? t.date(fromIso(defaultValue)) : "");
      setBad(false);
      box.current?.setCustomValidity("");
    };
    form.addEventListener("reset", reset);
    return () => form.removeEventListener("reset", reset);
  }, [defaultValue, t]);

  // The calendar closes on a click elsewhere or Escape.
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const y = month.getUTCFullYear();
  const m = month.getUTCMonth();
  const startGap = (new Date(Date.UTC(y, m, 1)).getUTCDay() + 1) % 7; // Saturday first
  const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const now = iso(today());

  return (
    <div>
      <div ref={wrap} className={`relative ${compact ? "w-40" : "w-full"}`}>
        <input
          ref={box}
          id={id}
          type="text"
          inputMode="text"
          autoComplete="off"
          value={text}
          required={required}
          disabled={disabled}
          placeholder={lang === "ar" ? "07 ديسمبر 2026" : "07 Dec 2026"}
          aria-invalid={bad || undefined}
          aria-describedby={rest["aria-describedby"]}
          onChange={(e) => {
            setText(e.target.value);
            setBad(false);
            box.current?.setCustomValidity("");
          }}
          onBlur={read}
          onKeyDown={(e) => {
            if (e.key === "Enter") read();
            if (e.key === "ArrowDown" && e.altKey) setOpen(true);
          }}
          className={`block w-full rounded-lg border bg-white py-2 pe-10 ps-3 text-sm shadow-sm focus:outline-none focus:ring-2 disabled:bg-slate-50 ${bad ? "border-red-400 focus:border-red-500 focus:ring-red-500/20" : "border-slate-300 focus:border-brand-500 focus:ring-brand-500/20"}`}
        />
        <input type="hidden" name={name} value={value} />
        <button
          type="button"
          disabled={disabled}
          aria-label={t("Calendar")}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="absolute inset-y-0 end-0 flex w-10 items-center justify-center rounded-e-lg text-slate-500 hover:text-brand-700"
        >
          <svg aria-hidden viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.75">
            <rect x="3" y="4.5" width="14" height="12.5" rx="2" />
            <path d="M3 8.5h14M7 2.5v4M13 2.5v4" strokeLinecap="round" />
          </svg>
        </button>
        {open && (
          <div role="dialog" aria-label={t("Calendar")} className="absolute start-0 top-full z-40 mt-1 w-72 rounded-xl border border-slate-200 bg-white p-3 shadow-xl">
            <div className="mb-2 flex items-center justify-between">
              <button type="button" aria-label={t("Previous month")} onClick={() => setMonth(new Date(Date.UTC(y, m - 1, 1)))} className="rounded-md px-2 py-1 text-slate-600 hover:bg-slate-100">
                <span aria-hidden className="inline-block rtl:rotate-180">‹</span>
              </button>
              <span className="text-sm font-semibold text-slate-800">{MONTHS[lang][m]} {y}</span>
              <button type="button" aria-label={t("Next month")} onClick={() => setMonth(new Date(Date.UTC(y, m + 1, 1)))} className="rounded-md px-2 py-1 text-slate-600 hover:bg-slate-100">
                <span aria-hidden className="inline-block rtl:rotate-180">›</span>
              </button>
            </div>
            <div className="grid grid-cols-7 gap-0.5 text-center text-xs">
              {WEEKDAYS[lang].map((d) => <span key={d} className="py-1 text-slate-400">{d}</span>)}
              {Array.from({ length: startGap }, (_, i) => <span key={`g${i}`} />)}
              {Array.from({ length: days }, (_, i) => {
                const d = isoDate(y, m, i + 1)!;
                const on = d === value;
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      choose(d);
                      setOpen(false);
                      box.current?.focus();
                    }}
                    className={`rounded-md py-1.5 text-sm ${on ? "bg-brand-600 font-semibold text-white" : d === now ? "font-semibold text-accent-600 ring-1 ring-inset ring-accent-500/40 hover:bg-slate-100" : "text-slate-700 hover:bg-slate-100"}`}
                  >
                    {i + 1}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
      {quick && !disabled && (
        <div className="mt-1 flex gap-3 text-xs">
          <button type="button" onClick={() => choose(now)} className="font-medium text-brand-700 hover:underline">{t("Today")}</button>
          <button type="button" onClick={() => choose(iso(addDays(today(), -1)))} className="font-medium text-brand-700 hover:underline">{t("Yesterday")}</button>
        </div>
      )}
      {bad && <p className="mt-1 text-xs font-medium text-red-700">{t("Write the date like 07 Dec 2026")}</p>}
    </div>
  );
}
