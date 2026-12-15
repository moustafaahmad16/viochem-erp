"use client";

import { useActionState } from "react";
import { Lock } from "lucide-react";
import { buttonClass } from "@/components/ui";
import { useT } from "@/i18n/client";
import { unlockAdmin, type UnlockState } from "./actions";

/** The admin page's own password, asked before anything on it shows. */
export function UnlockForm({ fromVariable }: { fromVariable: boolean }) {
  const t = useT();
  const [state, action, pending] = useActionState<UnlockState, FormData>(unlockAdmin, undefined);
  return (
    <form action={action} className="mx-auto mt-10 max-w-sm space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex items-center gap-2 text-slate-800">
        <Lock className="h-5 w-5 text-slate-500" />
        <h2 className="font-semibold">{t("Admin page password")}</h2>
      </div>
      <p className="text-sm text-slate-600">
        {fromVariable ? t("Enter the admin page password (ADMIN_PASSWORD) to open this page. It stays open for an hour.") : t("Enter your password to open this page. It stays open for an hour.")}
      </p>
      {state?.error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{t.message(state.error)}</div>}
      <input
        type="password"
        name="password"
        required
        autoFocus
        autoComplete="off"
        dir="ltr"
        aria-label={t("Password")}
        className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
      />
      <button type="submit" disabled={pending} className={`${buttonClass("primary")} w-full`}>
        {pending ? t("Checking…") : t("Open the admin page")}
      </button>
    </form>
  );
}
