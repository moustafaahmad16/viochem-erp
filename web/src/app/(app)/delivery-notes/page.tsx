import { BulkPrint, SelectAllBox, SelectBox } from "@/components/bulk-print";
import { Card, NameLink, PageHeader, RowLink, Table } from "@/components/ui";
import { db } from "@/lib/db";
import { qty } from "@/lib/format";
import { getT } from "@/i18n/server";
import { InvoiceNumber } from "../invoices/status";
import { DeliveryNoteStatusBadge } from "./status";

export async function generateMetadata() {
  return { title: (await getT())("Delivery notes") };
}

const FILTERS = [
  { key: "", label: "All" },
  { key: "OPEN", label: "Not invoiced yet" },
  { key: "INVOICED", label: "Invoiced" },
  { key: "CANCELLED", label: "Cancelled" },
] as const;

export default async function DeliveryNotesPage({ searchParams }: PageProps<"/delivery-notes">) {
  const t = await getT();
  const raw = String((await searchParams).status ?? "");
  const status = FILTERS.some((f) => f.key === raw) ? raw : "";
  const notes = await db.deliveryNote.findMany({
    where: status ? { status: status as "OPEN" | "INVOICED" | "CANCELLED" } : {},
    include: { customer: true, quote: true, invoice: true, lines: { include: { item: true } } },
    orderBy: [{ date: "desc" }, { id: "desc" }],
    take: 200,
  });

  return (
    <>
      <PageHeader title={t("Delivery notes")} subtitle={t("Made from a quotation the customer accepted. The invoice is made from the delivery note and carries its number.")} />
      <div className="mb-3 flex flex-wrap gap-1">
        {FILTERS.map((f) => (
          <a
            key={f.key}
            href={f.key ? `/delivery-notes?status=${f.key}` : "/delivery-notes"}
            className={`rounded-full px-3 py-1 text-sm ${status === f.key ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-200"}`}
          >
            {t(f.label)}
          </a>
        ))}
      </div>
      <BulkPrint kind="delivery-notes">
      <Card padded={false}>
        <Table
          head={<tr><th className="w-8"><SelectAllBox ids={notes.map((n) => n.id)} /></th><th>{t("Delivery note")}</th><th>{t("Customer")}</th><th>{t("Date")}</th><th>{t("Products")}</th><th>{t("Quotation")}</th><th>{t("Status")}</th><th>{t("Invoice")}</th></tr>}
          empty={t("No delivery notes here.")}
        >
          {notes.map((n) => (
            <tr key={n.id} className="hover:bg-slate-50">
              <td><SelectBox id={n.id} label={n.number} /></td>
              <td><RowLink href={`/delivery-notes/${n.id}`}>{n.number}</RowLink></td>
              <td><NameLink href={`/customers/${n.customerId}`}>{n.customer.name}</NameLink></td>
              <td>{t.date(n.date)}</td>
              <td className="text-slate-600">{n.lines.map((l) => `${l.item.name} ${qty(l.qty)} ${t(l.item.unit)}`).join(" · ")}</td>
              <td><RowLink href={`/quotes/${n.quoteId}`}>{n.quote.number}</RowLink></td>
              <td><DeliveryNoteStatusBadge status={n.status} /></td>
              <td>{n.invoice && <RowLink href={`/invoices/${n.invoice.id}`}><InvoiceNumber number={n.invoice.number} /></RowLink>}</td>
            </tr>
          ))}
        </Table>
      </Card>
      </BulkPrint>
    </>
  );
}
