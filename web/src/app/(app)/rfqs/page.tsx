import type { Prisma, RfqStatus } from "@prisma/client";
import { Card, PageHeader, RowLink, Table } from "@/components/ui";
import { MonthFilter } from "@/components/month-filter";
import { db } from "@/lib/db";
import { monthRange, monthsSince } from "@/lib/dates";
import { listHref } from "@/lib/format";
import { getT } from "@/i18n/server";
import { ListSearch, Pager } from "@/components/list-tools";
import { idsMatching, numberForms, PAGE_SIZE, pageParam, pageWindow, queryParam, slicePage } from "@/lib/paging";
import { sortByParam, sortParam } from "@/lib/sorting";
import { SortTh } from "@/components/sort-heading";
import { RfqStatusBadge } from "./status";

export async function generateMetadata() {
  return { title: (await getT())("Requests for quotation") };
}

const FILTERS = [
  { key: "", label: "Open" },
  { key: "ORDERED", label: "Ordered" },
  { key: "CANCELLED", label: "Cancelled" },
  { key: "all", label: "All" },
] as const;

export default async function RfqsPage({ searchParams }: PageProps<"/rfqs">) {
  const t = await getT();
  const params = await searchParams;
  const status = String(params.status ?? "");
  const month = String(params.month ?? "");
  const range = monthRange(month);
  const search = queryParam(params);
  const page = pageParam(params);
  const where: Prisma.RfqWhereInput = { ...(status === "all" ? {} : { status: (status === "ORDERED" || status === "CANCELLED" ? status : "OPEN") as RfqStatus }), ...(range ? { date: range } : {}) };
  if (search) {
    // A supplier it was sent to, a product on it, or its number.
    const [suppliers, items] = await Promise.all([db.supplier.findMany({ select: { id: true, name: true } }), db.item.findMany({ select: { id: true, name: true } })]);
    where.OR = [
      { suppliers: { some: { supplierId: { in: idsMatching(suppliers, search) } } } },
      { lines: { some: { itemId: { in: idsMatching(items, search) } } } },
      ...numberForms(search).map((n) => ({ number: { contains: n } })),
    ];
  }
  const sort = sortParam(params, ["number", "products", "date", "replyBy", "neededBy", "replies", "status"] as const);
  const [first, total, found] = await Promise.all([
    db.rfq.aggregate({ _min: { date: true } }),
    db.rfq.count({ where }),
    db.rfq.findMany({ where, include: { lines: { include: { item: true } }, suppliers: true }, orderBy: [{ date: "desc" }, { id: "desc" }], ...(sort ? {} : pageWindow(page)) }),
  ]);
  // Sorted by a column: the whole list is sorted, then this page of it is shown.
  const rfqs = sort ? slicePage(sortByParam(found, sort, { number: (r) => r.number, products: (r) => r.lines[0]?.item.name, date: (r) => r.date, replyBy: (r) => r.replyBy, neededBy: (r) => r.neededBy, replies: (r) => r.suppliers.filter((s) => s.repliedAt).length, status: (r) => r.status }), page) : found;

  return (
    <>
      <PageHeader
        title={t("Requests for quotation")}
        subtitle={t("Ask several suppliers for prices on one Excel sheet, load their replies, and see who to buy each product from.")}
        actions={
          <>
          </>
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-1">
        {FILTERS.map((f) => (
          <a key={f.key} href={listHref("/rfqs", { status: f.key, month: range ? month : undefined, q: search || undefined })} className={`rounded-full px-3 py-1 text-sm ${status === f.key ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-200"}`}>
            {t(f.label)}
          </a>
        ))}
        <div className="ms-auto"><MonthFilter months={monthsSince(first._min.date)} /></div>
      </div>
      <div className="mb-3"><ListSearch placeholder={t("Search by supplier, product or request number")} /></div>
      <Card padded={false}>
        <Table
          head={<tr><SortTh by="number">{t("Request")}</SortTh><SortTh by="products">{t("Products")}</SortTh><SortTh by="date" newest>{t("Date")}</SortTh><SortTh by="replyBy" newest>{t("Reply by")}</SortTh><SortTh by="neededBy" newest>{t("Needed by")}</SortTh><SortTh by="replies" num>{t("Replies")}</SortTh><SortTh by="status">{t("Status")}</SortTh></tr>}
          empty={search ? t("No requests match “{text}”.", { text: search }) : t("No requests here.")}
        >
          {rfqs.map((r) => {
            const names = r.lines.map((l) => l.item.name);
            return (
              <tr key={r.id} className="hover:bg-slate-50">
                <td><RowLink href={`/rfqs/${r.id}`}>{r.number}</RowLink></td>
                <td className="max-w-xs truncate">{names.slice(0, 3).join(", ")}{names.length > 3 && ` +${names.length - 3}`}</td>
                <td>{t.date(r.date)}</td>
                <td>{t.date(r.replyBy)}</td>
                <td>{t.date(r.neededBy)}</td>
                <td className="num">{r.suppliers.filter((s) => s.repliedAt).length} / {r.suppliers.length}</td>
                <td><RfqStatusBadge status={r.status} /></td>
              </tr>
            );
          })}
        </Table>
        <Pager total={total} page={page} size={PAGE_SIZE} />
      </Card>
    </>
  );
}
