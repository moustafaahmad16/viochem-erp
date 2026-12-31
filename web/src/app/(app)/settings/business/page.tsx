import { revalidatePath } from "next/cache";
import { ActionForm, Submit, type FormState } from "@/components/forms";
import { Card, PageHeader } from "@/components/ui";
import { fail } from "@/lib/actions";
import { getT } from "@/i18n/server";
import { requireAdmin } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { TEMPLATES, type ProductDetail } from "@/lib/industry";
import { getIndustry, setIndustry } from "@/lib/services/industry";

export async function generateMetadata() {
  return { title: (await getT())("Business type") };
}

const DETAIL_LABEL: Record<ProductDetail, string> = {
  casNumber: "CAS number",
  hazardClass: "Hazard class",
  brand: "Brand",
  modelNo: "Model or part number",
  specs: "Ratings and specs",
};

async function save(_: FormState, fd: FormData): Promise<FormState> {
  "use server";
  await requireAdmin();
  const id = String(fd.get("industry") ?? "");
  try {
    await setIndustry(id);
  } catch (e) {
    return fail(e);
  }
  await logActivity("Changed business type", "settings", null, { detail: id });
  revalidatePath("/", "layout");
  return { ok: "Saved." };
}

/** Settings → Business type: the industry template this company runs on. */
export default async function BusinessTypePage() {
  await requireAdmin();
  const t = await getT();
  const current = await getIndustry();
  return (
    <>
      <PageHeader title={t("Business type")} subtitle={t("The system fits itself to your trade: the details each product has, its units, and what shows under its name on lists and printed documents.")} />
      <Card className="max-w-3xl">
        <ActionForm action={save}>
          <fieldset className="space-y-3">
            <legend className="sr-only">{t("Business type")}</legend>
            {TEMPLATES.map((tpl) => (
              <label key={tpl.id} className="flex cursor-pointer gap-3 rounded-lg border border-slate-200 p-4 has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50">
                <input type="radio" name="industry" value={tpl.id} defaultChecked={tpl.id === current.id} className="mt-1" />
                <span className="text-sm">
                  <span className="block font-medium text-slate-900">{t(tpl.name)}</span>
                  <span className="block text-slate-600">{t("Product details")}: {tpl.details.map((d) => t(DETAIL_LABEL[d])).join(t.dir === "rtl" ? "، " : ", ")}</span>
                  <span className="block text-slate-600">{t("Units")}: {tpl.units.map((u) => t(u)).join(t.dir === "rtl" ? "، " : ", ")}</span>
                  <span className="block text-slate-600">{tpl.tracksExpiry ? t("Batches carry expiry dates, with expiring batches on the dashboard.") : t("No expiry dates to watch.")}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <p className="text-sm text-slate-600">{t("Switching changes only what the screens show. No product, invoice or balance changes, and details a product already has are kept.")}</p>
          <Submit>{t("Save")}</Submit>
        </ActionForm>
      </Card>
    </>
  );
}
