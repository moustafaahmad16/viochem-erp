import { ActionForm, Field, Select, Submit, TextArea } from "@/components/forms";
import { ButtonLink, Card, PageHeader } from "@/components/ui";
import { VAT_RATE } from "@/lib/costing";
import { toInputDate, today } from "@/lib/dates";
import { db } from "@/lib/db";
import { getT } from "@/i18n/server";
import { createLocalPurchase } from "../../shipments/actions";
import { PaymentTermsFields } from "../../shipments/payment-terms";

export async function generateMetadata() {
  return { title: (await getT())("New local purchase") };
}

/**
 * Step 1 of buying locally: who it is from and how they are paid. The products, with their batches,
 * are added on the next screen, then the goods are received into stock and the supplier is paid.
 */
export default async function NewLocalPurchasePage() {
  const t = await getT();
  // Local suppliers bill in EGP, so they come first.
  const suppliers = (await db.supplier.findMany({ orderBy: { name: "asc" } })).sort((a, b) => Number(a.currency !== "EGP") - Number(b.currency !== "EGP"));
  if (!suppliers.length) {
    return (
      <>
        <PageHeader title={t("New local purchase")} back={{ href: "/local-purchases", label: t("Local purchases") }} />
        <Card>
          <p className="mb-4 text-sm text-slate-600">{t("Add a supplier first, then come back to record the purchase.")}</p>
          <ButtonLink href="/suppliers">{t("Add a supplier")}</ButtonLink>
        </Card>
      </>
    );
  }
  return (
    <>
      <PageHeader
        title={t("New local purchase")}
        subtitle={t("Goods bought in Egypt, in EGP. You'll add the products on the next screen.")}
        back={{ href: "/local-purchases", label: t("Local purchases") }}
      />
      <Card>
        <ActionForm action={createLocalPurchase} className="grid gap-4 sm:grid-cols-2">
          <Select label={t("Supplier")} name="supplierId" options={suppliers.map((s) => ({ value: s.id, label: s.name }))} required />
          <Field label={t("Supplier invoice no.")} name="supplierInvoiceNo" hint={t("You can add it later, when the invoice comes.")} />
          <Field label={t("Order date")} name="orderDate" type="date" defaultValue={toInputDate(today())} required />
          <Field label={t("Supplier invoice date")} name="invoiceDate" type="date" hint={t("From this date the goods are owed to the supplier. Empty means the order date.")} />
          <Field
            label={t("VAT on the supplier's invoice (%)")}
            name="vatRate"
            inputMode="decimal"
            defaultValue={String(VAT_RATE)}
            required
            hint={t("Usually 14. Enter 0 if the invoice has no VAT. It is reclaimed against the VAT on your sales.")}
          />
          <div className="hidden sm:block" />
          <PaymentTermsFields />
          <TextArea label={t("Notes")} name="notes" className="sm:col-span-2" />
          <div className="sm:col-span-2">
            <Submit>{t("Create local purchase")}</Submit>
          </div>
        </ActionForm>
      </Card>
    </>
  );
}
