"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, useTransition } from "react";
import { RefreshCw, Sparkles } from "lucide-react";
import { useT } from "@/i18n/client";
import { briefing } from "@/app/(app)/vio-actions";
import { ROLE_INFO, VIO_ROLES, type VioRole } from "@/lib/vio/roles";
import type { BriefingItem } from "@/lib/vio/vio";
import { inline } from "./vio-text";

const TONE: Record<BriefingItem["tone"], string> = {
  urgent: "border-s-red-500",
  watch: "border-s-amber-400",
  good: "border-s-emerald-500",
};

/**
 * Vio's daily briefing on the dashboard: the few things each advisor thinks need attention today.
 * Loaded after the page, so the dashboard never waits for it; made once a day and then kept.
 */
export function VioBriefing() {
  const t = useT();
  const [role, setRole] = useState<VioRole>("sales");
  const [items, setItems] = useState<BriefingItem[] | null>(null);
  const [made, setMade] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const load = useCallback(
    (r: VioRole, refresh = false) =>
      start(async () => {
        setError(null);
        const b = await briefing(r, refresh);
        if ("error" in b) {
          setItems(null);
          setError(t.message(b.error));
          return;
        }
        setItems(b.items);
        setMade(b.createdAt);
      }),
    [t],
  );
  useEffect(() => {
    load(role);
  }, [load, role]);

  return (
    <section className="mb-6 rounded-xl border border-brand-100 bg-gradient-to-b from-brand-50 to-white shadow-sm">
      <div className="flex flex-wrap items-center gap-2 border-b border-brand-100 px-5 py-3">
        <Sparkles className="size-4 text-brand-600" aria-hidden />
        <h2 className="text-sm font-semibold text-slate-800">{t("Vio's briefing for today")}</h2>
        <div className="ms-auto flex flex-wrap gap-1">
          {VIO_ROLES.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRole(r)}
              className={`rounded-full px-2.5 py-1 text-xs font-medium ${r === role ? "bg-brand-600 text-white" : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"}`}
            >
              {t(ROLE_INFO[r].label)}
            </button>
          ))}
          <button type="button" onClick={() => load(role, true)} disabled={pending} title={t("Make it again with the latest figures")} className="rounded-full p-1.5 text-slate-500 hover:bg-white hover:text-slate-900 disabled:opacity-40">
            <RefreshCw className={`size-3.5 ${pending ? "animate-spin" : ""}`} aria-hidden />
          </button>
        </div>
      </div>
      <div className="p-5">
        {error && <p className="text-sm text-red-700">{error}</p>}
        {!error && pending && !items && <p className="animate-pulse text-sm text-slate-500">{t("Vio is reading today's figures…")}</p>}
        {!error && items && items.length === 0 && <p className="text-sm text-slate-500">{t("Nothing needs your attention here today.")}</p>}
        {!error && items && items.length > 0 && (
          <ul className={`grid gap-3 md:grid-cols-2 ${pending ? "opacity-50" : ""}`}>
            {items.map((i, k) => (
              <li key={k} className={`rounded-lg border border-slate-200 border-s-4 bg-white px-4 py-3 ${TONE[i.tone]}`}>
                <div className="text-sm font-semibold text-slate-900">{i.href ? <Link href={i.href} className="hover:underline">{i.title}</Link> : i.title}</div>
                <p className="mt-1 text-sm text-slate-600">{inline(i.detail)}</p>
              </li>
            ))}
          </ul>
        )}
        {made && !error && <p className="mt-3 text-xs text-slate-400">{t("Made {time}", { time: new Date(made).toLocaleTimeString(t.lang === "ar" ? "ar-EG" : "en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Cairo" }) })}</p>}
      </div>
    </section>
  );
}
