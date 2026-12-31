import type { Item } from "@prisma/client";
import { CasField, Field, Select, Submit, TextArea } from "@/components/forms";
import type { T } from "@/i18n/core";
import { ALL_UNITS, type IndustryTemplate } from "@/lib/industry";

/**
 * The product form. The industry template picks the trade's own details (CAS number and hazard
 * class for chemicals; brand, model and ratings for electrical supplies) and its units. Details the
 * template doesn't show are left out of the form, so saving keeps whatever the product already has.
 */
export function ItemFields({ item, code, t, industry }: { item?: Item; code?: string; t: T; industry: IndustryTemplate }) {
  const has = (d: IndustryTemplate["details"][number]) => industry.details.includes(d);
  const ex = industry.examples;
  // A unit from another template stays choosable on a product that already uses it.
  const units = [...industry.units, ...(item && !industry.units.includes(item.unit) && ALL_UNITS.includes(item.unit) ? [item.unit] : [])];
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label={t("Code")} name="code" defaultValue={item?.code ?? code} required dir="ltr" placeholder={t("e.g. {value}", { value: `${industry.codePrefix}001` })} hint={item ? undefined : t("The next free {prefix} number. You can change it.", { prefix: industry.codePrefix })} />
      <Field label={t("Internal name")} name="name" defaultValue={item?.name} required placeholder={t("The product name, e.g. {value}", { value: ex.name })} hint={t("The internal name. It shows everywhere inside the system.")} />
      <Field label={t("Public name")} name="publicName" defaultValue={item?.publicName ?? ""} dir="ltr" lang="en" placeholder={t("e.g. {value}", { value: ex.name })} hint={t("In English. Customers see it on quotes, invoices, delivery notes and the e-invoice. Leave empty to use the internal name.")} className="sm:col-span-2" />
      <TextArea label={t("Other names")} name="otherNames" defaultValue={item?.otherNames ?? ""} rows={3} placeholder={t("e.g. {value}", { value: ex.otherName })} hint={t("One per line. Search finds the product by any of them.")} className="sm:col-span-2" />
      <div className="grid gap-4 sm:col-span-2 sm:grid-cols-3">
        {has("casNumber") && <CasField label={t("CAS number")} name="casNumber" defaultValue={item?.casNumber ?? ""} placeholder={t("e.g. {value}", { value: "78-70-6" })} dir="ltr" hint={t("Several? Separate them with commas. The first is the main one.")} />}
        {has("brand") && <Field label={t("Brand")} name="brand" defaultValue={item?.brand ?? ""} placeholder={t("e.g. {value}", { value: "Schneider Electric" })} />}
        {has("modelNo") && <Field label={t("Model or part number")} name="modelNo" defaultValue={item?.modelNo ?? ""} placeholder={t("e.g. {value}", { value: "A9F74216" })} dir="ltr" hint={t("As printed on the box. Search finds the product by it.")} />}
        <Field label={t("HS code")} name="hsCode" defaultValue={item?.hsCode ?? ""} placeholder={t("e.g. {value}", { value: has("casNumber") ? "2905.22.00" : "8536.20.00" })} dir="ltr" hint={t("Several? Separate them with commas. The first is the main one.")} />
        <Field label={t("EGS code")} name="etaItemCode" defaultValue={item?.etaItemCode ?? ""} placeholder={t("e.g. {value}", { value: "EG-100324932-LIN001" })} dir="ltr" hint={t("As registered on the ETA portal. Needed to send e-invoices.")} />
      </div>
      <Select label={t("Unit")} name="unit" defaultValue={item?.unit ?? industry.units[0]} options={units.map((u) => ({ value: u, label: t(u) }))} />
      {has("hazardClass") && <Field label={t("Hazard class")} name="hazardClass" defaultValue={item?.hazardClass ?? ""} placeholder={t("e.g. Flammable liquid, Class 3")} />}
      {has("specs") && <Field label={t("Ratings and specs")} name="specs" defaultValue={item?.specs ?? ""} placeholder={t("e.g. {value}", { value: "230 V, 16 A, 1 pole, 6 kA" })} />}
      <Select label={t("ETA code type")} name="etaItemType" defaultValue={item?.etaItemType ?? "EGS"} options={[{ value: "EGS", label: t("EGS (your own code)") }, { value: "GS1", label: t("GS1 (barcode)") }]} />
      <Field label={t("Alert when stock falls to")} name="minQty" inputMode="decimal" placeholder={t("e.g. {value}", { value: "100" })} defaultValue={item?.minQty?.toString() ?? ""} hint={t("In the product's unit. Leave empty for no alert.")} />
      <TextArea label={t("Notes")} name="notes" defaultValue={item?.notes ?? ""} placeholder={t("Anything the team should know, e.g. storage or handling")} className="sm:col-span-2" />
      {item && (
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" name="active" defaultChecked={item.active} /> {t("Active (shows in lists for new invoices and shipments)")}
        </label>
      )}
      <div className="sm:col-span-2">
        <Submit>{item ? t("Save changes") : t("Add product")}</Submit>
      </div>
    </div>
  );
}
