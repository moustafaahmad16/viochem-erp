import { notFound } from "next/navigation";
import { ActionForm, Field, Select, Submit } from "@/components/forms";
import { Badge, Card, PageHeader, Table } from "@/components/ui";
import { getT } from "@/i18n/server";
import { LangSwitch } from "@/i18n/switch";
import { db } from "@/lib/db";
import { DEFAULT_INDUSTRY, industryTemplate, TEMPLATES } from "@/lib/industry";
import { missingOwnerSettings, ownerPageEnabled, ownerPageOpen } from "@/lib/owner/lock";
import { closeOwnerPage, createCompany, noteWindowsCompany, openOwnerPage } from "./actions";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  return { title: (await getT())("Companies") };
}

const RELEASES = "https://github.com/moustafaahmad16/viochem-erp/releases/latest";

/**
 * The owner's page: every company made, and a new one in one go. Only on the owner's own system
 * (OWNER_PASSWORD set on its server); anywhere else it doesn't exist. See src/lib/owner.
 */
export default async function OwnerPage() {
  if (!ownerPageEnabled()) notFound();
  const t = await getT();
  const types = TEMPLATES.map((tpl) => ({ value: tpl.id, label: t(tpl.name) }));

  if (!(await ownerPageOpen())) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="mb-1 font-semibold text-slate-900">{t("Companies")}</h1>
          <p className="mb-4 text-sm text-slate-500">{t("The owner's page. Type its password to open it.")}</p>
          <ActionForm action={openOwnerPage}>
            <Field label={t("Password")} name="password" type="password" autoComplete="current-password" required autoFocus dir="ltr" />
            <div className="[&>button]:w-full"><Submit>{t("Open")}</Submit></div>
          </ActionForm>
          <div className="mt-4 text-center"><LangSwitch /></div>
        </div>
      </main>
    );
  }

  const [companies, missing] = [await db.companyCopy.findMany({ orderBy: { createdAt: "desc" } }), missingOwnerSettings()];
  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <PageHeader
        title={t("Companies")}
        subtitle={t("Every company runs the same system on its own database. Fixes and new features reach all of them.")}
        actions={<><LangSwitch /><form action={closeOwnerPage}><button className="text-sm text-brand-700 hover:underline">{t("Lock")}</button></form></>}
      />

      <Card title={t("Companies made")} padded={false} className="mb-6">
        <Table head={<tr><th>{t("Company")}</th><th>{t("Business type")}</th><th>{t("Runs")}</th><th>{t("Address")}</th><th>{t("First admin")}</th><th>{t("Made")}</th></tr>} empty={t("None yet.")}>
          {companies.map((c) => (
            <tr key={c.id}>
              <td className="font-medium">{c.name}</td>
              <td>{t(industryTemplate(c.industry).name)}</td>
              <td><Badge color={c.kind === "online" ? "blue" : "gray"}>{c.kind === "online" ? t("Online") : t("Windows app")}</Badge></td>
              <td dir="ltr">{c.url ? <a href={c.url} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">{c.url.replace(/^https:\/\//, "")}</a> : "—"}</td>
              <td dir="ltr" className="text-sm">{c.adminEmail ?? "—"}</td>
              <td className="whitespace-nowrap">{t.date(c.createdAt)}</td>
            </tr>
          ))}
        </Table>
      </Card>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card title={t("New company online")} className="lg:col-span-3">
          {missing.length > 0 && (
            <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
              {t("To make online copies, set these on this server: {names}. OWNER_DATABASE_URL is a direct PostgreSQL connection allowed to create databases; VERCEL_TOKEN is a token from Vercel → Account settings → Tokens, with VERCEL_TEAM_ID when the projects are in a team.", { names: missing.join(", ") })}
            </p>
          )}
          <ActionForm action={createCompany} resetOnSuccess>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("Company name")} name="name" required placeholder={t("e.g. {value}", { value: "Nour Electric" })} hint={t("Short, as it shows in the menu and the browser tab.")} />
              <Field label={t("Full trading name")} name="tradingName" placeholder={t("e.g. {value}", { value: "Nour Electric for Trading" })} hint={t("At the top of documents sent out. Empty means the company name.")} />
              <Select label={t("Business type")} name="industry" defaultValue={DEFAULT_INDUSTRY} options={types} hint={t("Fits the system to your trade. It can't be changed later.")} />
              <Field label={t("Web address name")} name="slug" required dir="ltr" placeholder="nour-electric" hint={t("Lower-case letters, digits and dashes. The company opens at name.vercel.app.")} />
              <Field label={t("Logo (optional)")} name="logo" type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hint={t("PNG, JPEG, WebP or SVG, under 40 KB. Without one, the company name shows instead.")} className="sm:col-span-2" />
              <Field label={t("First admin's email")} name="adminEmail" type="email" required dir="ltr" />
              <Field label={t("First admin's password")} name="adminPassword" type="password" autoComplete="new-password" required minLength={12} dir="ltr" hint={t("At least 12 characters. Give it to the company; it also opens their admin page.")} />
            </div>
            <p className="text-sm text-slate-600">{t("Makes a new database and a new Vercel project for the company. Nothing in any other company changes. Each online company may add to the hosting bill.")}</p>
            <Submit>{t("Make the company")}</Submit>
          </ActionForm>
        </Card>

        <Card title={t("New company on Windows")} className="lg:col-span-2">
          <ol className="mb-4 list-decimal space-y-2 ps-5 text-sm text-slate-700">
            <li>{t("On the company's main computer, download and install the Windows app from")} <a href={RELEASES} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">{t("the latest release")}</a>.</li>
            <li>{t("On its first start it asks for the company name, logo and business type, then the first admin. Its data stays on that computer.")}</li>
            <li>{t("Add it here so this list has every company.")}</li>
          </ol>
          <ActionForm action={noteWindowsCompany} resetOnSuccess>
            <Field label={t("Company name")} name="name" required />
            <Select label={t("Business type")} name="industry" defaultValue={DEFAULT_INDUSTRY} options={types} />
            <Submit variant="secondary">{t("Add to the list")}</Submit>
          </ActionForm>
        </Card>
      </div>
    </main>
  );
}
