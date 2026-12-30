import { BulkPrint, SelectAllBox, SelectBox } from "@/components/bulk-print";
import { Card, PageHeader, RowLink, Table, NameLink } from "@/components/ui";
import { invoiceTotals } from "@/lib/costing";
import { db } from "@/lib/db";
import { listHref, money } from "@/lib/format";
import type { Prisma } from "@prisma/client";
import { getT } from "@/i18n/server";
import { ListSearch, Pager } from "@/components/list-tools";
import { idsMatching, numberForms, PAGE_SIZE, pageParam, pageWindow, queryParam, slicePage } from "@/lib/paging";
import { sortByParam, sortParam } from "@/lib/sorting";
import { SortTh } from "@/components/sort-heading";
import { QuoteStatusBadge } from "./status";

export async function generateMetadata() {
  return { title: (await getT())("Quotations") };
}

const FILTERS = [
  { key: "", label: "All" },
  { key: "OPEN", label: "Open" },
  { key: "CONFIRMED", label: "Confirmed" },
  { key: "ACCEPTED", label: "Accepted" },
  { key: "DECLINED", label: "Declined" },
] as const;

export default async function QuotesPage({ searchParams }: PageProps<"/quotes">) {
  const t = await getT();
  const params = await searchParams;
  const raw = String(params.status ?? "");
  const status = FILTERS.some((f) => f.key === raw) ? raw : "";
  const search = queryParam(params);
  const page = pageParam(params);
  const where: Prisma.QuoteWhereInput = status ? { status: status as "OPEN" | "CONFIRMED" | "ACCEPTED" | "DECLINED" } : {};
  if (search) {
    const customers = idsMatching(await db.customer.findMany({ select: { id: true, name: true } }), search);
    where.OR = [{ customerId: { in: customers } }, ...numberForms(search).map((n) => ({ number: { contains: n } }))];
  }
  const sort = sortParam(params, ["number", "customer", "date", "validUntil", "status", "total"] as const);
  const [total, found] = await Promise.all([
    db.quote.count({ where }),
    db.quote.findMany({ where, include: { customer: true, lines: true }, orderBy: [{ date: "desc" }, { id: "desc" }], ...(sort ? {} : pageWindow(page)) }),
  ]);
  // Sorted by a column: the whole list is sorted, then this page of it is shown.
  const quotes = sort ? slicePage(sortByParam(found, sort, { number: (q) => q.number, customer: (q) => q.customer.name, date: (q) => q.date, validUntil: (q) => q.validUntil, status: (q) => q.status, total: (q) => invoiceTotals(q.lines, q.vatRate.toString()).total }), page) : found;

  return (
    <>
      <PageHeader title={t("Quotations")} />
      <div className="mb-3 flex flex-wrap gap-1">
        {FILTERS.map((f) => (
          <a
            key={f.key}
            href={listHref("/quotes", { status: f.key || undefined, q: search || undefined })}
            className={`rounded-full px-3 py-1 text-sm ${status === f.key ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-200"}`}
          >
            {t(f.label)}
          </a>
        ))}
      </div>
      <div className="mb-3"><ListSearch placeholder={t("Search by customer or quotation number")} /></div>
      <BulkPrint kind="quotes">
      <Card padded={false}>
        <Table
          head={<tr><th className="w-8"><SelectAllBox ids={quotes.filter((q) => q.lines.length > 0).map((q) => q.id)} /></th><SortTh by="number">{t("Quotation")}</SortTh><SortTh by="customer">{t("Customer")}</SortTh><SortTh by="date" newest>{t("Date")}</SortTh><SortTh by="validUntil" newest>{t("Valid until")}</SortTh><SortTh by="status">{t("Status")}</SortTh><SortTh by="total" num>{t("Total (EGP)")}</SortTh></tr>}
          empty={search ? t("No quotations match “{text}”.", { text: search }) : t("No quotations here.")}
        >
          {quotes.map((q) => (
            <tr key={q.id} className="hover:bg-slate-50">
              <td><SelectBox id={q.id} disabled={q.lines.length === 0 && t("It has no products yet.")} label={q.number} /></td>
              <td><RowLink href={`/quotes/${q.id}`}>{q.number}</RowLink></td>
              <td><NameLink href={`/customers/${q.customerId}`}>{q.customer.name}</NameLink></td>
              <td>{t.date(q.date)}</td>
              <td>{q.validUntil ? t.date(q.validUntil) : ""}</td>
              <td><QuoteStatusBadge status={q.status} validUntil={q.validUntil} /></td>
              <td className="num">{money(invoiceTotals(q.lines, q.vatRate.toString()).total)}</td>
            </tr>
          ))}
        </Table>
        <Pager total={total} page={page} size={PAGE_SIZE} />
      </Card>
      </BulkPrint>
    </>
  );
}
