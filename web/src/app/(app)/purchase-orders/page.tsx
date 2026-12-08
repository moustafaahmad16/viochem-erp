import type { Prisma, PurchaseOrderStatus } from "@prisma/client";
import { BulkPrint, SelectAllBox, SelectBox } from "@/components/bulk-print";
import { ButtonLink, Card, PageHeader, RowLink, Table, NameLink } from "@/components/ui";
import { MonthFilter } from "@/components/month-filter";
import { db } from "@/lib/db";
import { monthRange, monthsSince } from "@/lib/dates";
import { listHref, money, pct } from "@/lib/format";
import { orderProgress } from "@/lib/services/orders";
import { getT } from "@/i18n/server";
import { ListSearch, Pager } from "@/components/list-tools";
import { idsMatching, numberForms, PAGE_SIZE, pageParam, pageWindow, queryParam } from "@/lib/paging";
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
  const [first, total, orders] = await Promise.all([
    db.purchaseOrder.aggregate({ _min: { date: true } }),
    db.purchaseOrder.count({ where }),
    db.purchaseOrder.findMany({ where, include: { supplier: true, lines: { include: { shipmentLines: true } } }, orderBy: [{ date: "desc" }, { id: "desc" }], ...pageWindow(page) }),
  ]);

  return (
    <>
      <PageHeader
        title={t("Purchase orders")}
        subtitle={t("What you've ordered from suppliers. Nothing is owed until the goods are put on a shipment.")}
        actions={<ButtonLink href="/purchase-orders/new">{t("New purchase order")}</ButtonLink>}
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
              <th>{t("Order")}</th>
              <th>{t("Supplier")}</th>
              <th>{t("Date")}</th>
              <th>{t("Expected")}</th>
              <th className="num">{t("Total")}</th>
              <th className="num">{t("Shipped")}</th>
              <th>{t("Status")}</th>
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
