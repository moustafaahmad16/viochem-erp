import { ActionForm, Field, Submit, TextArea } from "@/components/forms";
import { Card, PageHeader } from "@/components/ui";
import { getT } from "@/i18n/server";
import { requireAdmin } from "@/lib/auth";
import { toInputDate, today } from "@/lib/dates";
import { accountOptions, AccountSelect } from "../../../payments/parts";
import { createAsset } from "../../actions";

export async function generateMetadata() {
  return { title: (await getT())("Add an asset") };
}

export default async function NewAssetPage() {
  await requireAdmin();
  const [accounts, t] = await Promise.all([accountOptions({ egpOnly: true }), getT()]);
  return (
    <>
      <PageHeader title={t("Add an asset")} back={{ href: "/ledger/assets", label: t("Fixed assets") }} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <ActionForm action={createAsset}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("Name")} name="name" required placeholder={t("e.g. Toyota Hilux, warehouse racking")} />
              <Field label={t("Kind")} name="category" placeholder={t("Vehicles, Equipment, Furniture, Computers")} />
              <Field label={t("Date bought")} name="acquiredOn" type="date" defaultValue={toInputDate(today())} required />
              <AccountSelect label="Paid from" accounts={accounts} />
              <Field label={t("Cost before VAT (EGP)")} name="cost" inputMode="decimal" required />
              <Field label={t("VAT (EGP)")} name="vat" inputMode="decimal" hint={t("If the invoice shows VAT you can reclaim")} />
              <Field label={t("Useful life (years)")} name="lifeYears" inputMode="decimal" required defaultValue="5" hint={t("Your accountant sets this, often by the tax law's rates")} />
              <Field label={t("Value left at the end (EGP)")} name="salvage" inputMode="decimal" hint={t("What it could be sold for after its life. Usually 0.")} />
            </div>
            <TextArea label={t("Notes")} name="notes" />
            <Submit>{t("Add asset")}</Submit>
          </ActionForm>
        </Card>
        <Card title={t("Asset or expense?")}>
          <ul className="list-disc space-y-2 ps-5 text-sm text-slate-600">
            <li>{t("An asset lasts more than a year: a vehicle, a machine, racking, a computer. It is added here, and a share of its cost becomes an expense each month.")}</li>
            <li>{t("Work that makes it last longer or do more, like a new engine, is added to the assets too.")}</li>
            <li>{t("Repairs and upkeep that keep it working as it was are ordinary expenses, under Maintenance.")}</li>
          </ul>
        </Card>
      </div>
    </>
  );
}
