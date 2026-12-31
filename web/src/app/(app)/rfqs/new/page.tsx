import { ActionForm, Field, Submit, TextArea } from "@/components/forms";
import { Card, PageHeader } from "@/components/ui";
import { db } from "@/lib/db";
import { lowStock } from "@/lib/services/alerts";
import { productMovement, safetyStock } from "@/lib/services/rankings";
import { stillToBuy, supplyGap } from "@/lib/services/requests";
import { getT } from "@/i18n/server";
import { nextCode } from "@/lib/names";
import { createItemInPicker } from "../../products/actions";
import { ItemFields } from "../../products/item-form";
import { createRfq } from "../actions";
import { ProductRows } from "../product-rows";

export async function generateMetadata() {
  return { title: (await getT())("New request for quotation") };
}

export default async function NewRfqPage({ searchParams }: PageProps<"/rfqs/new">) {
  const t = await getT();
  const sp = await searchParams;
  const months = [1, 2, 3].includes(Number(sp.months)) ? Number(sp.months) : 1;
  const [items, codes, start] = await Promise.all([
    db.item.findMany({ where: { active: true }, orderBy: { name: "asc" } }),
    db.item.findMany({ select: { code: true } }),
    sp.from === "low-stock" ? lowStock().then((rows) => rows.map((r) => ({ itemId: r.itemId, short: r.short })))
    : sp.from === "gap" ? supplyGap().then((g) => g.ours.map((r) => ({ itemId: r.itemId!, short: stillToBuy(r) })))
    : sp.from === "safety" ? productMovement().then((rows) => safetyStock(rows).map((r) => ({ itemId: r.itemId, short: r.periods[months - 1].short.toDecimalPlaces(0, 0) })))
    : Promise.resolve([]),
  ]);

  return (
    <>
      <PageHeader
        title={t("New request for quotation")}
        subtitle={t("Choose the products and quantities, then save. Next you'll download the sheet to send suppliers.")}
        back={{ href: "/rfqs", label: t("Requests for quotation") }}
      />
      <ActionForm action={createRfq} className="max-w-4xl space-y-4">
        <Card padded={false} className="min-w-0">
          <ProductRows
            items={items.map((i) => ({ id: i.id, code: i.code, name: i.name, publicName: i.publicName, otherNames: i.otherNames, cas: i.casNumber, unit: i.unit }))}
            newProduct={{ action: createItemInPicker, fields: <ItemFields code={nextCode(codes.map((c) => c.code))} t={t} /> }}
            initial={start.filter((r) => r.short.gt(0)).map((r) => ({ itemId: r.itemId, qty: r.short.toString() }))}
          />
        </Card>
        <div className="grid max-w-xl gap-3 sm:grid-cols-2">
          <Field label={t("Currency")} name="currency" placeholder={t("e.g. {value}", { value: "USD" })} maxLength={3} dir="ltr" hint={t("Asked of every supplier. Empty lets each write their own.")} />
          <Field label={t("Incoterms")} name="incoterm" placeholder={t("e.g. {value}", { value: "CIF Alexandria" })} dir="ltr" />
          <Field label={t("Please reply by")} name="replyBy" type="date" hint={t("Shown on the sheet sent to suppliers.")} />
        </div>
        <details className="text-sm">
          <summary className="cursor-pointer text-slate-600">{t("More options")}</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label={t("Needed in Egypt by")} name="neededBy" type="date" hint={t("Offers that would arrive later count as more expensive.")} />
            <TextArea label={t("Notes for suppliers")} name="notes" placeholder={t("e.g. CIF Alexandria, COA and MSDS with the offer")} />
          </div>
        </details>
        <Submit>{t("Save")}</Submit>
      </ActionForm>
    </>
  );
}
