import { ActionForm, Field, Select, Submit } from "@/components/forms";
import { DEFAULT_INDUSTRY, TEMPLATES } from "@/lib/industry";
import { getT } from "@/i18n/server";
import { LangSwitch } from "@/i18n/switch";
import { db } from "@/lib/db";
import { isCloud, isDesktop } from "@/lib/desktop/config";
import { login, setup } from "./actions";
import { getIndustry } from "@/lib/services/industry";
import { getCompany } from "@/lib/services/company";

export async function generateMetadata() {
  return { title: (await getT())("Sign in") };
}

export default async function LoginPage() {
  const t = await getT();
  const company = await getCompany();
  // The Windows app on its first start has nobody to sign in as, so it asks for the first admin.
  const desktop = isDesktop() && !isCloud();
  const firstRun = desktop && (await db.user.count()) === 0;
  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-50 via-white to-accent-50 px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          {/* A new system has no company yet: no logo or tagline until it is set up. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {!firstRun && <img src="/company-logo" alt={company.tradingName} className="mx-auto h-24 w-auto" />}
          {!firstRun && <div className="mt-1 text-sm text-slate-500">{t((await getIndustry()).tagline)}</div>}
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          {firstRun ? (
            <ActionForm action={setup}>
              <div>
                <h1 className="font-semibold text-slate-900">{t("Set up the company")}</h1>
                <p className="mt-1 text-sm text-slate-500">{t("Done once, on this computer's first start. The company, its business type and logo can't be changed here later. Then create the first admin: you can add everyone else afterwards, under Users.")}</p>
              </div>
              <Field label={t("Company name")} name="company" required autoFocus placeholder={t("e.g. {value}", { value: "Nour Electric" })} hint={t("Short, as it shows in the menu and the browser tab.")} />
              <Field label={t("Full trading name")} name="tradingName" placeholder={t("e.g. {value}", { value: "Nour Electric for Trading" })} hint={t("At the top of documents sent out. Empty means the company name.")} />
              <Field label={t("Logo (optional)")} name="logo" type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hint={t("PNG, JPEG, WebP or SVG, under 40 KB. Without one, the company name shows instead.")} />
              <Select label={t("Business type")} name="industry" defaultValue={DEFAULT_INDUSTRY} options={TEMPLATES.map((tpl) => ({ value: tpl.id, label: t(tpl.name) }))} hint={t("Fits the system to your trade. It can't be changed later.")} />
              <h2 className="border-t border-slate-100 pt-4 text-sm font-semibold text-slate-900">{t("First admin")}</h2>
              <Field label={t("Name")} name="name" required />
              <Field label={t("Email")} name="email" type="email" autoComplete="email" required dir="ltr" />
              <Field label={t("Password")} name="password" type="password" autoComplete="new-password" required minLength={8} dir="ltr" hint={t("At least 8 characters")} />
              <Field label={t("Password again")} name="confirm" type="password" autoComplete="new-password" required dir="ltr" />
              <div className="pt-1 [&>button]:w-full">
                <Submit>{t("Set up and start")}</Submit>
              </div>
            </ActionForm>
          ) : (
            <ActionForm action={login}>
              <Field label={t("Email")} name="email" type="email" autoComplete="email" required autoFocus dir="ltr" />
              <Field label={t("Password")} name="password" type="password" autoComplete="current-password" required dir="ltr" />
              <div className="pt-1 [&>button]:w-full">
                <Submit>{t("Sign in")}</Submit>
              </div>
              <details className="text-sm text-slate-500">
                <summary className="cursor-pointer">{t("Forgot your password?")}</summary>
                <p className="mt-2">{t("Ask an admin to set a new one for you, under Users.")}</p>
                {desktop && <p className="mt-2">{t("If you are the only admin: on the main computer, in the VIOCHEM app, open File, then Reset an admin's password.")}</p>}
              </details>
            </ActionForm>
          )}
        </div>
        <div className="mt-4 text-center">
          <LangSwitch />
        </div>
      </div>
    </main>
  );
}
