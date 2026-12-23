import { revalidatePath } from "next/cache";
import { ActionForm, Field, Select, Submit, type FormState } from "@/components/forms";
import { Badge, buttonClass, Card, Detail, PageHeader } from "@/components/ui";
import { fail, text } from "@/lib/actions";
import { getT } from "@/i18n/server";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { isDesktop, readConfig, writeConfig } from "@/lib/desktop/config";
import { accessToken, etaConfig, signingMode } from "@/lib/eta/client";
import { etaSettings } from "@/lib/services/einvoice";
import { UserError } from "@/lib/services/errors";
import { SignerCheck } from "./signer-check";
import { logActivity } from "@/lib/activity";

export async function generateMetadata() {
  return { title: (await getT())("E-invoice settings") };
}

async function save(_: FormState, fd: FormData): Promise<FormState> {
  "use server";
  await requireAdmin();
  try {
    const taxId = text(fd, "taxId") ?? "";
    if (taxId && !/^\d{9}$/.test(taxId)) throw new UserError("The tax registration number is 9 digits.");
    await db.etaSettings.upsert({
      where: { id: 1 },
      create: {},
      update: {
        taxId,
        name: text(fd, "name") ?? "VIOCHEM",
        tradingName: text(fd, "tradingName") ?? "Viochem For Trading and Industry",
        activityCode: text(fd, "activityCode") ?? "",
        branchId: text(fd, "branchId") ?? "0",
        governate: text(fd, "governate") ?? "",
        city: text(fd, "city") ?? "",
        street: text(fd, "street") ?? "",
        buildingNo: text(fd, "buildingNo") ?? "",
        postalCode: text(fd, "postalCode"),
        documentVersion: text(fd, "documentVersion") === "0.9" ? "0.9" : "1.0",
      },
    });
  } catch (e) {
    return fail(e);
  }
  await logActivity("Changed e-invoice settings", "settings");
  revalidatePath("/settings/eta");
  return { ok: "Saved." };
}

/** The Windows app keeps the connection here, since there is no Vercel to put it in. */
async function saveConnection(_: FormState, fd: FormData): Promise<FormState> {
  "use server";
  await requireAdmin();
  if (!isDesktop()) return { error: "Something went wrong. Please try again." };
  const before = readConfig().eta;
  writeConfig({
    eta: {
      environment: text(fd, "environment") === "production" ? "production" : "preprod",
      clientId: text(fd, "clientId") ?? "",
      // Left empty, the secret already saved stays.
      clientSecret: text(fd, "clientSecret") ?? before.clientSecret,
      sealOn: text(fd, "sealOn") === "sender" ? "sender" : "here",
    },
  });
  await logActivity("Changed the tax authority connection", "settings");
  revalidatePath("/settings/eta");
  return { ok: "Saved." };
}

async function testLogin(): Promise<FormState> {
  "use server";
  await requireAdmin();
  try {
    await accessToken();
  } catch (e) {
    return fail(e);
  }
  return { ok: "Logged in to the tax authority." };
}

const Yes = async ({ on }: { on: boolean }) => {
  const t = await getT();
  return on ? <Badge color="green">{t("Set")}</Badge> : <Badge color="amber">{t("Not set")}</Badge>;
};

export default async function EtaSettingsPage() {
  await requireAdmin();
  const s = await etaSettings();
  const c = etaConfig();
  const t = await getT();
  const mode = signingMode(s.documentVersion);
  const desktop = isDesktop();
  return (
    <>
      <PageHeader title={t("E-invoice settings")} subtitle={t("How VIOCHEM is registered with the Egyptian Tax Authority")} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title={t("VIOCHEM's details")} className="lg:col-span-2">
          <ActionForm action={save}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("Registered name")} name="name" defaultValue={s.name} required />
              <Field label={t("Full name on documents")} name="tradingName" defaultValue={s.tradingName} required hint={t("At the top of the RFQ sheet sent to suppliers")} />
              <Field label={t("Tax registration number")} name="taxId" defaultValue={s.taxId} inputMode="numeric" hint={t("9 digits")} />
              <Field label={t("Activity code")} name="activityCode" defaultValue={s.activityCode} hint={t("From the ETA portal, e.g. 4669")} />
              <Field label={t("Branch ID")} name="branchId" defaultValue={s.branchId} hint={t("0 for the main branch")} />
              <Field label={t("Governorate")} name="governate" defaultValue={s.governate} />
              <Field label={t("City or area")} name="city" defaultValue={s.city} />
              <Field label={t("Street")} name="street" defaultValue={s.street} />
              <Field label={t("Building no.")} name="buildingNo" defaultValue={s.buildingNo} />
              <Field label={t("Postal code")} name="postalCode" defaultValue={s.postalCode ?? ""} />
              <Select
                label={t("Document version")}
                name="documentVersion"
                defaultValue={s.documentVersion}
                options={[{ value: "1.0", label: t("1.0 (signed, for real invoices)") }, { value: "0.9", label: t("0.9 (unsigned, pre-production testing only)") }]}
              />
            </div>
            <Submit>{t("Save")}</Submit>
          </ActionForm>
        </Card>
        <Card title={t("Connection")}>
          <dl className="space-y-3">
            <Detail label={t("Environment")}>{t(c.environment === "production" ? "Production (real invoices)" : "Pre-production (testing)")}</Detail>
            <Detail label={t("Client ID and secret")}><Yes on={Boolean(c.clientId && c.clientSecret)} /></Detail>
            <Detail label={t("Signing")}>
              {t(mode === "none" ? "Not needed for version 0.9" : mode === "browser" ? "E-seal on the computer that sends" : desktop ? "E-seal on the computer VIOCHEM is installed on" : "Signing service (ETA_SIGNER_URL)")}
            </Detail>
          </dl>
          {desktop ? (
            <ActionForm action={saveConnection} className="mt-4 space-y-3">
              <Select
                label={t("Environment")}
                name="environment"
                defaultValue={c.environment}
                options={[{ value: "preprod", label: t("Pre-production (testing)") }, { value: "production", label: t("Production (real invoices)") }]}
              />
              <Field label={t("Client ID")} name="clientId" defaultValue={c.clientId} dir="ltr" autoComplete="off" />
              <Select
                label={t("The e-seal USB token is plugged into")}
                name="sealOn"
                defaultValue={c.sealOn}
                options={[{ value: "here", label: t("This computer, where VIOCHEM is installed") }, { value: "sender", label: t("The computer invoices are sent from (e.g. the accountant's laptop)") }]}
              />
              <Field label={t("Client secret")} name="clientSecret" type="password" dir="ltr" autoComplete="new-password" placeholder={c.clientSecret ? "••••••••" : ""} hint={c.clientSecret ? t("Leave empty to keep the saved one") : t("From the ETA portal, under ERP system registration")} />
              <Submit>{t("Save connection")}</Submit>
            </ActionForm>
          ) : (
            <p className="mt-4 text-xs text-slate-500">
              {t("These are kept in Vercel, not here: ETA_ENVIRONMENT, ETA_CLIENT_ID and ETA_CLIENT_SECRET. After changing them, redeploy.")}
            </p>
          )}
          <div className="mt-4">
            <ActionForm action={testLogin}>
              <Submit variant="secondary">{t("Test the login")}</Submit>
            </ActionForm>
          </div>
        </Card>
        {desktop && mode === "server" && (
          <Card title={t("E-seal signer")} className="lg:col-span-3">
            <ol className="list-decimal space-y-2 ps-5 text-sm text-slate-700">
              <li>{t("Plug the e-seal USB token into this computer, and install its driver from its supplier (Egypt Trust or MCDR) if it isn't already.")}</li>
              <li>{t("In the app's E-invoice menu, choose Start e-seal signer, and enter the token's PIN when Windows asks.")}</li>
              <li>{t("Invoices sent from any device on the network are then signed here. The app starts the signer again each time it opens.")}</li>
            </ol>
          </Card>
        )}
        {mode === "browser" && (
          <Card title={t("E-seal signer")} className="lg:col-span-3">
            <div className="grid gap-6 lg:grid-cols-2">
              <ol className="list-decimal space-y-2 ps-5 text-sm text-slate-700">
                <li>{t("On the computer the e-seal USB token is plugged into, install the token's driver from its supplier (Egypt Trust or MCDR) if it isn't already.")}</li>
                <li>{t("On that computer, download VIOCHEM signer and double-click it. If Windows warns about the file, choose More info, then Run anyway.")}</li>
                <li>{t("Enter the token's PIN when Windows asks. Leave the black window open; it signs each invoice you send.")}</li>
                <li>{t("Send e-invoices from that computer. If the browser asks to allow access to devices on your network, allow it.")}</li>
                <li>{t("After that, Send to ETA starts it by itself when it isn't open. The first time, the browser asks to open VIOCHEM signer: tick Always allow, then Open. Keep the file where it is; if you move it, double-click it once again.")}</li>
              </ol>
              <div className="space-y-4">
                <a href="/settings/eta/signer" download className={buttonClass("primary")}>{t("Download VIOCHEM signer")}</a>
                <SignerCheck />
                <p className="text-xs text-slate-500">{t("The signer only signs for this website, and only while the token is plugged in. The invoice never leaves VIOCHEM's systems except to the tax authority.")}</p>
              </div>
            </div>
          </Card>
        )}
      </div>
    </>
  );
}
