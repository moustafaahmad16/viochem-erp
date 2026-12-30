import { BulkPrint, SelectAllBox, SelectBox } from "@/components/bulk-print";
import { Card, PageHeader, RowLink, Table, NameLink } from "@/components/ui";
import { db } from "@/lib/db";
import { listHref, money } from "@/lib/format";
import type { Prisma } from "@prisma/client";
import { creditTotals } from "@/lib/services/credits";
import { getT } from "@/i18n/server";
import { ListSearch, Pager } from "@/components/list-tools";
import { idsMatching, numberForms, PAGE_SIZE, pageParam, pageWindow, queryParam, slicePage } from "@/lib/paging";
import { sortByParam, sortParam } from "@/lib/sorting";
import { SortTh } from "@/components/sort-heading";
import { EtaBadge, InvoiceStatusBadge } from "../invoices/status";

export async function generateMetadata() {
  return { title: (await getT())("Credit notes") };
}

const FILTERS = [
  { key: "", label: "All" },
  { key: "DRAFT", label: "Drafts" },
  { key: "POSTED", label: "Posted" },
  { key: "CANCELLED", label: "Cancelled" },
] as const;

export default async function CreditNotesPage({ searchParams }: PageProps<"/credit-notes">) {
  const t = await getT();
  const params = await searchParams;
  const status = String(params.status ?? "");
  const search = queryParam(params);
  const page = pageParam(params);
  const where: Prisma.CreditNoteWhereInput = status ? { status: status as "DRAFT" | "POSTED" | "CANCELLED" } : {};
  if (search) {
    const customers = idsMatching(await db.customer.findMany({ select: { id: true, name: true } }), search);
    where.OR = [{ customerId: { in: customers } }, ...numberForms(search).flatMap((n) => [{ number: { contains: n } }, { invoice: { number: { contains: n } } }])];
  }
  const sort = sortParam(params, ["number", "invoice", "customer", "date", "status", "eta", "total"] as const);
  const [total, found] = await Promise.all([
    db.creditNote.count({ where }),
    db.creditNote.findMany({ where, include: { customer: true, invoice: true, lines: true }, orderBy: [{ date: "desc" }, { id: "desc" }], ...(sort ? {} : pageWindow(page)) }),
  ]);
  // Sorted by a column: the whole list is sorted, then this page of it is shown.
  const notes = sort ? slicePage(sortByParam(found, sort, { number: (n) => n.number, invoice: (n) => n.invoice.number, customer: (n) => n.customer.name, date: (n) => n.date, status: (n) => n.status, eta: (n) => (n.status !== "DRAFT" ? n.etaStatus : null), total: (n) => creditTotals(n).total }), page) : found;

  return (
    <>
      <PageHeader title={t("Credit notes")} subtitle={t("Goods returned and prices reduced after an invoice. Start one from the invoice.")} />
      <div className="mb-3 flex flex-wrap gap-1">
        {FILTERS.map((f) => (
          <a
            key={f.key}
            href={listHref("/credit-notes", { status: f.key || undefined, q: search || undefined })}
            className={`rounded-full px-3 py-1 text-sm ${status === f.key ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-200"}`}
          >
            {t(f.label)}
          </a>
        ))}
      </div>
      <div className="mb-3"><ListSearch placeholder={t("Search by customer, credit note or invoice number")} /></div>
      <BulkPrint kind="credit-notes">
      <Card padded={false}>
        <Table
          head={<tr><th className="w-8"><SelectAllBox ids={notes.filter((n) => n.status !== "DRAFT").map((n) => n.id)} /></th><SortTh by="number">{t("Credit note")}</SortTh><SortTh by="invoice">{t("Invoice")}</SortTh><SortTh by="customer">{t("Customer")}</SortTh><SortTh by="date" newest>{t("Date")}</SortTh><SortTh by="status">{t("Status")}</SortTh><SortTh by="eta">{t("E-invoice")}</SortTh><SortTh by="total" num>{t("Total (EGP)")}</SortTh></tr>}
          empty={search ? t("No credit notes match “{text}”.", { text: search }) : t("No credit notes here.")}
        >
          {notes.map((n) => (
            <tr key={n.id} className="hover:bg-slate-50">
              <td><SelectBox id={n.id} disabled={n.status === "DRAFT" && t("Drafts can't be printed.")} label={n.number} /></td>
              <td><RowLink href={`/credit-notes/${n.id}`}>{n.number}</RowLink></td>
              <td><RowLink href={`/invoices/${n.invoiceId}`}>{n.invoice.number}</RowLink></td>
              <td><NameLink href={`/customers/${n.customerId}`}>{n.customer.name}</NameLink></td>
              <td>{t.date(n.date)}</td>
              <td><InvoiceStatusBadge status={n.status} /></td>
              <td>{n.status !== "DRAFT" && <EtaBadge status={n.etaStatus} />}</td>
              <td className="num">{money(creditTotals(n).total)}</td>
            </tr>
          ))}
        </Table>
        <Pager total={total} page={page} size={PAGE_SIZE} />
      </Card>
      </BulkPrint>
    </>
  );
}
