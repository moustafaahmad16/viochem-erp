"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useT } from "@/i18n/client";
import { ActionForm, type FormState } from "./forms";

type Props = {
  title: string;
  /** Adds the record; answers with `created` (see FormState). */
  action: (state: FormState, fd: FormData) => Promise<FormState>;
  /** The fields of the record's own form, the same ones as on its page. */
  fields: ReactNode;
  onCreated: (created: NonNullable<NonNullable<FormState>["created"]>) => void;
  onClose: () => void;
  /** Typed into these boxes as the window opens, like the name searched for and not found. */
  prefill?: Record<string, string>;
};

/**
 * A small window over the page to add a record without leaving the form underneath: everything
 * typed there stays. Esc or ✕ closes it.
 */
export function AddDialog({ title, action, fields, onCreated, onClose, prefill }: Props) {
  const t = useT();
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      // A list open inside the window closes first (it marks the key as handled).
      if (e.key === "Escape" && !e.defaultPrevented) closeRef.current();
    };
    document.addEventListener("keydown", esc);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", esc);
      document.body.style.overflow = overflow;
    };
  }, []);

  useEffect(() => {
    let first: HTMLInputElement | null = null;
    for (const [name, value] of Object.entries(prefill ?? {})) {
      const input = box.current?.querySelector<HTMLInputElement>(`input[name="${name}"]`);
      if (input && value && !input.value) {
        input.value = value;
        first ??= input;
      }
    }
    (first ?? box.current?.querySelector<HTMLInputElement>("input:not([type=hidden])"))?.focus();
    // Only as the window opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return createPortal(
    // Its own form, outside the page's form: saving it must not send the page's form too.
    <div className="fixed inset-0 z-40 overflow-y-auto bg-slate-900/40 p-3 sm:p-8" onSubmit={(e) => e.stopPropagation()}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby={titleId} className="mx-auto w-full max-w-2xl rounded-xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <h2 id={titleId} className="text-base font-semibold text-slate-900">
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label={t("Close")} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-700">
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <div className="p-4">
          <ActionForm action={action} onSuccess={(state) => state.created && onCreated(state.created)}>
            {fields}
          </ActionForm>
        </div>
      </div>
    </div>,
    document.body,
  );
}
