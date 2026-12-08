import Link from "next/link";
import { getT } from "@/i18n/server";

/** What a wrong or old link shows: in the language on screen, with a way back. */
export async function NotFoundPage() {
  const t = await getT();
  return (
    <div className="mx-auto max-w-md py-20 text-center">
      <p className="text-5xl font-semibold text-brand-600">404</p>
      <h1 className="mt-4 text-xl font-semibold text-slate-900">{t("This page wasn't found")}</h1>
      <p className="mt-2 text-sm text-slate-600">{t("The link may be old, or the record was deleted. Use Find anything (Ctrl+K) to look for it, or go back to the dashboard.")}</p>
      <Link href="/" className="mt-6 inline-flex rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">{t("Go to the dashboard")}</Link>
    </div>
  );
}
