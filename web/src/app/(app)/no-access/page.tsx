import Link from "next/link";
import { ShieldOff } from "lucide-react";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  return { title: (await getT())("No access") };
}

/** Shown in place of a page that the signed-in person's role doesn't open. */
export default async function NoAccessPage() {
  const t = await getT();
  return (
    <div className="mx-auto max-w-md py-20 text-center">
      <ShieldOff className="mx-auto h-12 w-12 text-brand-600" strokeWidth={1.5} />
      <h1 className="mt-4 text-xl font-semibold text-slate-900">{t("You don't have access to this page")}</h1>
      <p className="mt-2 text-sm text-slate-600">{t("Your role doesn't include it. Ask an admin if you need it.")}</p>
      <Link href="/" className="mt-6 inline-flex rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">{t("Go to the dashboard")}</Link>
    </div>
  );
}
