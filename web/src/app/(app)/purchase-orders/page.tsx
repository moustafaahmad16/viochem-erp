import type { Prisma, PurchaseOrderStatus } from "@prisma/client";
import { BulkPrint, SelectAllBox, SelectBox } from "@/components/bulk-print";
import { Card, PageHeader, RowLink, Table, NameLink } from "@/components/ui";
import { MonthFilter } from "@/components/month-filter";
import { db } from "@/lib/db";
import { monthRange, monthsSince } from "@/lib/dates";
import { listHref, money, pct } from "@/lib/format";
import { orderProgress } from "@/lib/services/orders";
import { getT } from "@/i18n/server";
import { ListSearch, Pager } from "@/components/list-tools";
import { idsMatching, numberForms, PAGE_SIZE, pageParam, pageWindow, queryParam, slicePage } from "@/lib/paging";
import { sortByParam, sortParam } from "@/lib/sorting";
import { SortTh } from "@/components/sort-heading";
import { OrderStatusBadge } from "./status";

export async function generateMetadata() {
  return { title: (await getT())("Purchase orders") };
}

const FILTERS = [
  { key: "", label: "Open" },
  { key: "CLOSED", label: "Closed" },
  { key: "CANCELLED", label: "Cancelled" },
  { key: "all", label: "All" },
] as const;

export default async function PurchaseOrdersPage({ searchParams }: PageProps<"/purchase-orders">) {
  const t = await getT();
  const params = await searchParams;
  const status = String(params.status ?? "");
  const month = String(params.month ?? "");
  const range = monthRange(month);
  const search = queryParam(params);
  const page = pageParam(params);
  const where: Prisma.PurchaseOrderWhereInput = { ...(status === "all" ? {} : { status: (status === "CLOSED" || status === "CANCELLED" ? status : "OPEN") as PurchaseOrderStatus }), ...(range ? { date: range } : {}) };
  if (search) {
    const suppliers = idsMatching(await db.supplier.findMany({ select: { id: true, name: true } }), search);
    where.OR = [{ supplierId: { in: suppliers } }, ...numberForms(search).map((n) => ({ number: { contains: n } }))];
  }
  const sort = sortParam(params, ["number", "supplier", "date", "expected", "total", "shipped", "status"] as const);
  const [first, total, found] = await Promise.all([
    db.purchaseOrder.aggregate({ _min: { date: true } }),
    db.purchaseOrder.count({ where }),
    db.purchaseOrder.findMany({ where, include: { supplier: true, lines: { include: { shipmentLines: true } } }, orderBy: [{ date: "desc" }, { id: "desc" }], ...(sort ? {} : pageWindow(page)) }),
  ]);
  // Sorted by a column: the whole list is sorted, then this page of it is shown.
  const orders = sort ? slicePage(sortByParam(found, sort, { number: (o) => o.number, supplier: (o) => o.supplier.name, date: (o) => o.date, expected: (o) => o.expectedDate, total: (o) => orderProgress(o).value, shipped: (o) => orderProgress(o).percentShipped, status: (o) => o.status }), page) : found;

  return (
    <>
      <PageHeader
        title={t("Purchase orders")}
        subtitle={t("What you've ordered from suppliers. Nothing is owed until the goods are put on a shipment.")}
      />
      <div className="mb-3 flex flex-wrap items-center gap-1">
        {FILTERS.map((f) => (
          <a
            key={f.key}
            href={listHref("/purchase-orders", { status: f.key, month: range ? month : undefined, q: search || undefined })}
            className={`rounded-full px-3 py-1 text-sm ${status === f.key ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-200"}`}
          >
            {t(f.label)}
          </a>
        ))}
        <div className="ms-auto"><MonthFilter months={monthsSince(first._min.date)} /></div>
      </div>
      <div className="mb-3"><ListSearch placeholder={t("Search by supplier or order number")} /></div>
      <BulkPrint kind="purchase-orders">
      <Card padded={false}>
        <Table
          head={
            <tr>
              <th className="w-8"><SelectAllBox ids={orders.map((o) => o.id)} /></th>
              <SortTh by="number">{t("Order")}</SortTh>
              <SortTh by="supplier">{t("Supplier")}</SortTh>
              <SortTh by="date" newest>{t("Date")}</SortTh>
              <SortTh by="expected" newest>{t("Expected")}</SortTh>
              <SortTh by="total" num>{t("Total")}</SortTh>
              <SortTh by="shipped" num>{t("Shipped")}</SortTh>
              <SortTh by="status">{t("Status")}</SortTh>
            </tr>
          }
          empty={search ? t("No purchase orders match “{text}”.", { text: search }) : t("No purchase orders here.")}
        >
          {orders.map((o) => {
            const p = orderProgress(o);
            return (
              <tr key={o.id} className="hover:bg-slate-50">
                <td><SelectBox id={o.id} label={o.number} /></td>
                <td><RowLink href={`/purchase-orders/${o.id}`}>{o.number}</RowLink></td>
                <td><NameLink href={`/suppliers/${o.supplierId}`}>{o.supplier.name}</NameLink></td>
                <td>{t.date(o.date)}</td>
                <td>{t.date(o.expectedDate)}</td>
                <td className="num">{o.currency} {money(p.value)}</td>
                <td className="num">{pct(p.percentShipped)}</td>
                <td><OrderStatusBadge status={o.status} /></td>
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
