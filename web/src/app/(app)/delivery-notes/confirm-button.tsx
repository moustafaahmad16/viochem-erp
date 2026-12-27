"use client";

import { useRef } from "react";
import { ActionForm, Field, Submit } from "@/components/forms";
import { buttonClass } from "@/components/ui";
import { useT } from "@/i18n/client";
import { confirmDeliveryNote } from "./actions";

/**
 * Confirming a draft delivery note asks, in a pop-up, for its number: the serial printed on the paper
 * note from the delivery note book. The system never makes one up.
 */
export function ConfirmNoteButton({ id }: { id: number }) {
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" onClick={() => dialog.current?.showModal()} className={buttonClass("primary")}>
        {t("Confirm delivery note")}
      </button>
      <dialog
        ref={dialog}
        dir={t.dir}
        onClick={(e) => e.target === dialog.current && dialog.current.close()}
        className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-900/40"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-3">
          <h2 className="text-base font-semibold">{t("Confirm delivery note")}</h2>
          <button type="button" onClick={() => dialog.current?.close()} aria-label={t("Close")} className="rounded-md px-2 text-xl leading-none text-slate-400 hover:bg-slate-100 hover:text-slate-700">×</button>
        </div>
        <div className="px-5 py-4">
          <ActionForm action={confirmDeliveryNote.bind(null, id)} onSuccess={() => dialog.current?.close()}>
            <Field label={t("Delivery note number")} name="number" dir="ltr" required autoFocus hint={t("The serial printed on your delivery note book.")} />
            <Submit>{t("Confirm")}</Submit>
          </ActionForm>
        </div>
      </dialog>
    </>
  );
}
