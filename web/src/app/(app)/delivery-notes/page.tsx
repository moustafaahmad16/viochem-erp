import { BulkPrint, SelectAllBox, SelectBox } from "@/components/bulk-print";
import { Card, NameLink, PageHeader, RowLink, Table } from "@/components/ui";
import { db } from "@/lib/db";
import { listHref, qty } from "@/lib/format";
import type { Prisma } from "@prisma/client";
import { getT } from "@/i18n/server";
import { ListSearch, Pager } from "@/components/list-tools";
import { idsMatching, numberForms, PAGE_SIZE, pageParam, pageWindow, queryParam, slicePage } from "@/lib/paging";
import { sortByParam, sortParam } from "@/lib/sorting";
import { SortTh } from "@/components/sort-heading";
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

/** How many products a row lists before it says "+N more". */
const PRODUCTS_SHOWN = 3;

export default async function DeliveryNotesPage({ searchParams }: PageProps<"/delivery-notes">) {
  const t = await getT();
  const params = await searchParams;
  const raw = String(params.status ?? "");
  const status = FILTERS.some((f) => f.key === raw) ? raw : "";
  const search = queryParam(params);
  const page = pageParam(params);
  const where: Prisma.DeliveryNoteWhereInput = status ? { status: status as "OPEN" | "INVOICED" | "CANCELLED" } : {};
  if (search) {
    // The customer, the delivery note's number, or the quotation or invoice it belongs to.
    const customers = idsMatching(await db.customer.findMany({ select: { id: true, name: true } }), search);
    where.OR = [
      { customerId: { in: customers } },
      ...numberForms(search).flatMap((n) => [{ number: { contains: n } }, { quote: { number: { contains: n } } }, { invoice: { number: { contains: n } } }]),
    ];
  }
  const sort = sortParam(params, ["number", "customer", "date", "products", "quote", "status", "invoice"] as const);
  const [total, found] = await Promise.all([
    db.deliveryNote.count({ where }),
    db.deliveryNote.findMany({
      where,
      include: { customer: true, quote: true, invoice: true, lines: { include: { item: true } } },
      orderBy: [{ date: "desc" }, { id: "desc" }],
      ...(sort ? {} : pageWindow(page)),
    }),
  ]);
  // Sorted by a column: the whole list is sorted, then this page of it is shown.
  const notes = sort ? slicePage(sortByParam(found, sort, { number: (n) => n.number, customer: (n) => n.customer.name, date: (n) => n.date, products: (n) => n.lines[0]?.item.name, quote: (n) => n.quote.number, status: (n) => n.status, invoice: (n) => n.invoice?.number }), page) : found;

  return (
    <>
      <PageHeader title={t("Delivery notes")} subtitle={t("Made from a quotation the customer accepted. The invoice is made from the delivery note and carries its number.")} />
      <div className="mb-3 flex flex-wrap gap-1">
        {FILTERS.map((f) => (
          <a
            key={f.key}
            href={listHref("/delivery-notes", { status: f.key || undefined, q: search || undefined })}
            className={`rounded-full px-3 py-1 text-sm ${status === f.key ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-200"}`}
          >
            {t(f.label)}
          </a>
        ))}
      </div>
      <div className="mb-3"><ListSearch placeholder={t("Search by customer, delivery note, quotation or invoice number")} /></div>
      <BulkPrint kind="delivery-notes">
      <Card padded={false}>
        <Table
          head={<tr><th className="w-8"><SelectAllBox ids={notes.map((n) => n.id)} /></th><SortTh by="number">{t("Delivery note")}</SortTh><SortTh by="customer">{t("Customer")}</SortTh><SortTh by="date" newest>{t("Date")}</SortTh><SortTh by="products">{t("Products")}</SortTh><SortTh by="quote">{t("Quotation")}</SortTh><SortTh by="status">{t("Status")}</SortTh><SortTh by="invoice">{t("Invoice")}</SortTh></tr>}
          empty={search ? t("No delivery notes match “{text}”.", { text: search }) : t("No delivery notes here.")}
        >
          {notes.map((n) => {
            // A note can carry dozens of products: the row shows the first few and a count,
            // and the whole list is on hover and on the note itself.
            const products = n.lines.map((l) => `${l.item.name} ${qty(l.qty)} ${t(l.item.unit)}`);
            const shown = products.slice(0, PRODUCTS_SHOWN);
            return (
              <tr key={n.id} className="hover:bg-slate-50">
                <td><SelectBox id={n.id} label={n.number} /></td>
                <td className="whitespace-nowrap"><RowLink href={`/delivery-notes/${n.id}`}>{n.number}</RowLink></td>
                <td className="min-w-32"><NameLink href={`/customers/${n.customerId}`}>{n.customer.name}</NameLink></td>
                <td className="whitespace-nowrap">{t.date(n.date)}</td>
                <td className="text-slate-600" title={products.length > PRODUCTS_SHOWN ? products.join("\n") : undefined}>
                  <div>
                  <div className="line-clamp-2">{shown.join(" · ")}</div>
                  {products.length > PRODUCTS_SHOWN && (
                    <a href={`/delivery-notes/${n.id}`} className="text-xs font-medium text-brand-700 hover:underline">{t("+{n} more", { n: products.length - PRODUCTS_SHOWN })}</a>
                  )}
                  </div>
                </td>
                <td className="whitespace-nowrap"><RowLink href={`/quotes/${n.quoteId}`}>{n.quote.number}</RowLink></td>
                <td className="whitespace-nowrap"><DeliveryNoteStatusBadge status={n.status} /></td>
                <td className="whitespace-nowrap">{n.invoice && <RowLink href={`/invoices/${n.invoice.id}`}><InvoiceNumber number={n.invoice.number} /></RowLink>}</td>
              </tr>
            );
          })}
        </Table>
        <Pager total={total} page={page} size={PAGE_SIZE} />
      </Card>
      </BulkPrint>
    </>
  );
}
