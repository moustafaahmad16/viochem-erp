"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Plus, X } from "lucide-react";
import { useT } from "@/i18n/client";
import { canEditPath } from "@/lib/permissions";
import { useAccess, useViewOnly } from "./access";
import { ActionForm, type FormState } from "./forms";
import { SearchSelect, type PickOption } from "./search-select";

const NEW = "__new__";

type Props = {
  label: string;
  name: string;
  options: PickOption[];
  defaultValue?: string | number;
  placeholder?: string;
  required?: boolean;
  /** Adds the customer; answers with `created` (see FormState). */
  action: (state: FormState, fd: FormData) => Promise<FormState>;
  /** The fields of the customer form, the same ones as on the Customers page. */
  fields: ReactNode;
};

/**
 * The customer box of a quotation, request, invoice or cheque. Beside choosing a customer, it can
 * add a new one in a small window over the page; once saved, the new customer is chosen here, and
 * the page stays where it is with everything already typed.
 */
export function CustomerSelect({ label, name, options, defaultValue, placeholder, required, action, fields }: Props) {
  const t = useT();
  const id = useId();
  const titleId = useId();
  const access = useAccess();
  const viewOnly = useViewOnly();
  // Only for someone whose role may add customers, on a page they may change.
  const canAdd = !viewOnly && canEditPath(access, "/customers");

  const [added, setAdded] = useState<PickOption[]>([]);
  const all = useMemo(() => {
    // The page reloads its list after a save; a customer added here is then in it already.
    const known = new Set(options.map((o) => String(o.value)));
    const list = [...options, ...added.filter((o) => !known.has(String(o.value)))];
    return list.sort((a, b) => a.label.localeCompare(b.label));
  }, [options, added]);
  const shown = useMemo(() => (canAdd ? [{ value: NEW, label: `+ ${t("New customer…")}`, always: true }, ...all] : all), [all, canAdd, t]);

  // With no empty choice, a customer is always chosen, never the "+ New customer" row.
  const [value, setValue] = useState(() => String(defaultValue ?? (placeholder === undefined ? (options[0]?.value ?? "") : "")));
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState("");
  const trigger = useRef<HTMLDivElement>(null);

  const close = () => {
    setAdding(false);
    trigger.current?.querySelector("button")?.focus();
  };

  useEffect(() => {
    if (!adding) return;
    const esc = (e: KeyboardEvent) => {
      // A list open inside the window closes first (it marks the key as handled).
      if (e.key === "Escape" && !e.defaultPrevented) close();
    };
    document.addEventListener("keydown", esc);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", esc);
      document.body.style.overflow = overflow;
    };
  }, [adding]);

  useEffect(() => {
    if (!note) return;
    const hide = setTimeout(() => setNote(""), 4000);
    return () => clearTimeout(hide);
  }, [note]);

  const created = (state: NonNullable<FormState>) => {
    if (!state.created) return;
    const { id: newId, label: newLabel } = state.created;
    setAdded((a) => [...a, { value: newId, label: newLabel }]);
    setValue(String(newId));
    setNote(t("{name} added and chosen.", { name: newLabel }));
    close();
  };

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <label htmlFor={id} className="block text-sm font-medium text-slate-700">
          {label}
        </label>
        {canAdd && (
          <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline">
            <Plus className="size-3.5" strokeWidth={2} aria-hidden />
            {t("New customer")}
          </button>
        )}
      </div>
      <div ref={trigger}>
        <SearchSelect
          id={id}
          name={name}
          options={shown}
          value={value}
          onChange={(v) => (v === NEW ? setAdding(true) : setValue(v))}
          placeholder={placeholder}
          required={required}
        />
      </div>
      {note && (
        <p role="status" className="mt-1 text-xs text-emerald-700">
          ✓ {note}
        </p>
      )}
      {adding &&
        createPortal(
          // Its own form, outside the page's form: saving it must not send the page's form too.
          <div className="fixed inset-0 z-40 overflow-y-auto bg-slate-900/40 p-3 sm:p-8" onSubmit={(e) => e.stopPropagation()}>
            <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="mx-auto w-full max-w-xl rounded-xl bg-white shadow-xl">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                <h2 id={titleId} className="text-base font-semibold text-slate-900">
                  {t("New customer")}
                </h2>
                <button type="button" onClick={close} aria-label={t("Close")} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-700">
                  <X className="size-5" aria-hidden />
                </button>
              </div>
              <div className="p-4">
                <ActionForm action={action} onSuccess={created}>
                  {fields}
                </ActionForm>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
