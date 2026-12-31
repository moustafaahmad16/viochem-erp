"use client";

import { createContext, startTransition, useActionState, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { useT } from "@/i18n/client";
import { normalizeCasList } from "@/lib/chemistry";
import { buttonClass } from "./ui";
import { SearchSelect, type SearchSelectProps } from "./search-select";
import { DateInput } from "./date-input";
import { useViewOnly } from "./access";

export { SearchSelect, type PickOption } from "./search-select";

/**
 * `created` names a record the action just added, so a picker can choose it straight away.
 * `details` carries what the picker shows of it beside the name, like a product's CAS number and unit.
 */
export type FormState = { error?: string; ok?: string; warning?: string; created?: { id: number; label: string; details?: Record<string, string | null> } } | undefined;
type Action = (state: FormState, formData: FormData) => Promise<FormState>;

const PendingContext = createContext(false);

/**
 * A form that runs a server action and shows its error message, if any.
 * What was typed stays in the fields when the action fails, so nobody has to fill a form twice.
 */
export function ActionForm({ action, children, className = "space-y-4", resetOnSuccess = false, onSuccess }: { action: Action; children: ReactNode; className?: string; resetOnSuccess?: boolean; onSuccess?: (state: NonNullable<FormState>) => void }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const t = useT();
  const viewOnly = useViewOnly();
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (resetOnSuccess && state?.ok) ref.current?.reset();
    if (state?.ok) onSuccess?.(state);
    // Only when a new result comes back, not when the caller re-renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, resetOnSuccess]);

  // A short "Saved" note once an action finishes without a message of its own, so nobody presses
  // Save twice wondering whether it worked.
  const [saved, setSaved] = useState(false);
  const wasPending = useRef(false);
  useEffect(() => {
    const finished = wasPending.current && !pending;
    wasPending.current = pending;
    if (!finished || state?.error || state?.ok) return;
    const show = setTimeout(() => setSaved(true), 0);
    const hide = setTimeout(() => setSaved(false), 2500);
    return () => {
      clearTimeout(show);
      clearTimeout(hide);
    };
  }, [pending, state]);

  return (
    <form
      ref={ref}
      action={formAction}
      onSubmit={(e) => {
        // Submitting by hand stops React from clearing the fields afterwards.
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => formAction(fd));
      }}
    >
      {state?.error && <div role="alert" className="mb-4 whitespace-pre-line rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{t.message(state.error)}</div>}
      {state?.ok && <div role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{t.message(state.ok)}</div>}
      {state?.warning && <div role="alert" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{t.message(state.warning)}</div>}
      {/* On a page the role may only look at, the fields are locked (and Submit hides itself). */}
      <fieldset disabled={viewOnly} className={`min-w-0 ${className}`}>
        <PendingContext.Provider value={pending}>{children}</PendingContext.Provider>
      </fieldset>
      {saved && (
        <div role="status" className="pointer-events-none fixed inset-x-0 bottom-6 z-50 mx-auto w-fit rounded-full bg-emerald-700 px-4 py-2 text-sm font-medium text-white shadow-lg">
          ✓ {t("Saved.")}
        </div>
      )}
    </form>
  );
}

export function Submit({ children, variant = "primary", confirm }: { children: ReactNode; variant?: "primary" | "secondary" | "danger"; confirm?: string }) {
  const formPending = useFormStatus().pending;
  const actionPending = useContext(PendingContext);
  const pending = formPending || actionPending;
  const t = useT();
  if (useViewOnly()) return null;
  return (
    <button
      type="submit"
      disabled={pending}
      className={buttonClass(variant)}
      onClick={(e) => {
        if (confirm && !window.confirm(t(confirm))) e.preventDefault();
      }}
    >
      {pending ? t("Saving…") : children}
    </button>
  );
}

const inputClass =
  "block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20";

type FieldProps = { label: string; name: string; hint?: string; className?: string };

/** Label, control and hint, wired together so the hint is read out but isn't part of the label. */
function Labelled({ label, hint, className, children }: { label: string; hint?: string; className: string; children: (id: string, hintId?: string) => ReactNode }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-slate-700">
        {label}
      </label>
      {children(id, hintId)}
      {hint && (
        <p id={hintId} className="mt-1 text-xs text-slate-500">
          {hint}
        </p>
      )}
    </div>
  );
}

export function Field({ label, name, hint, className = "", ...input }: FieldProps & React.InputHTMLAttributes<HTMLInputElement>) {
  if (input.type === "date") return <DateField label={label} name={name} hint={hint} className={className} {...input} />;
  return <Labelled label={label} hint={hint} className={className}>{(id, hintId) => <input id={id} name={name} aria-describedby={hintId} className={inputClass} {...input} />}</Labelled>;
}

/**
 * A CAS number box that takes whatever is pasted into it (from PubChem, a supplier's PDF, a
 * spreadsheet) and tidies it when you leave the box, so "CAS No. 78‑70‑6 " shows as 78-70-6.
 */
export function CasField({ onBlur, ...props }: FieldProps & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <Field
      inputMode="text"
      autoComplete="off"
      spellCheck={false}
      onBlur={(e) => {
        const tidy = normalizeCasList(e.currentTarget.value);
        if (tidy !== e.currentTarget.value) e.currentTarget.value = tidy;
        onBlur?.(e);
      }}
      {...props}
    />
  );
}

/**
 * Browsers show date boxes in the computer's own order (often month first), which is how dates got
 * mixed up before. So dates are shown and typed as "20 Aug 2026" in a box of our own (DateInput).
 */
function DateField({ label, name, hint, className = "", defaultValue, required, disabled }: FieldProps & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <Labelled label={label} hint={hint} className={className}>
      {(id, hintId) => <DateInput id={id} name={name} aria-describedby={hintId} defaultValue={defaultValue ? String(defaultValue) : ""} required={required} disabled={disabled} quick />}
    </Labelled>
  );
}

export function TextArea({ label, name, hint, className = "", ...input }: FieldProps & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <Labelled label={label} hint={hint} className={className}>{(id, hintId) => <textarea id={id} name={name} rows={3} aria-describedby={hintId} className={inputClass} {...input} />}</Labelled>;
}

/** A labelled choice from a list, picked in a search window (see SearchSelect). */
export function Select({ label, name, hint, className = "", ...props }: FieldProps & Omit<SearchSelectProps, "name" | "id" | "aria-describedby" | "className">) {
  return <Labelled label={label} hint={hint} className={className}>{(id, hintId) => <SearchSelect id={id} name={name} aria-describedby={hintId} {...props} />}</Labelled>;
}
