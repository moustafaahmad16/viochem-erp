import Decimal from "decimal.js";
import { canSeeMoney } from "@/lib/auth";
import type { Prisma } from "@prisma/client";
import { Card, PageHeader, RowLink, Table, NameLink } from "@/components/ui";
import { MonthFilter } from "@/components/month-filter";
import { addsToCost } from "@/lib/costing";
import { db } from "@/lib/db";
import { monthRange, monthsSince } from "@/lib/dates";
import { getT } from "@/i18n/server";
import { ListSearch, Pager } from "@/components/list-tools";
import { idsMatching, numberForms, PAGE_SIZE, pageParam, pageWindow, queryParam, slicePage } from "@/lib/paging";
import { sortByParam, sortParam } from "@/lib/sorting";
import { SortTh } from "@/components/sort-heading";
import { money } from "@/lib/format";
import { StatusBadge } from "./status";

export async function generateMetadata() {
  return { title: (await getT())("Shipments") };
}

export default async function ShipmentsPage({ searchParams }: PageProps<"/shipments">) {
  const params = await searchParams;
  const range = monthRange(String(params.month ?? ""));
  const search = queryParam(params);
  const page = pageParam(params);
  // Local purchases have their own list.
  const where: Prisma.ShipmentWhereInput = { local: false, ...(range ? { orderDate: range } : {}) };
  if (search) {
    // The supplier, the shipment's number or the supplier's invoice number.
    const suppliers = idsMatching(await db.supplier.findMany({ select: { id: true, name: true } }), search);
    where.OR = [{ supplierId: { in: suppliers } }, ...numberForms(search).flatMap((n) => [{ ref: { contains: n } }, { supplierInvoiceNo: { contains: n } }])];
  }
  // What a shipment cost landed here, in pounds: its goods at the exchange rate and the charges that add to cost.
  const landed = (s: { lines: { qty: { toString(): string }; unitPrice: { toString(): string } }[]; fxRate: { toString(): string }; charges: (Parameters<typeof addsToCost>[0] & { amountEgp: { toString(): string } })[] }) => {
    const goods = s.lines.reduce((sum, l) => sum.plus(new Decimal(l.qty.toString()).times(l.unitPrice.toString())), new Decimal(0)).times(s.fxRate.toString());
    return s.charges.filter(addsToCost).reduce((sum, c) => sum.plus(c.amountEgp.toString()), goods);
  };
  const sees = await canSeeMoney();
  const sort = sortParam(params, ["ref", "supplier", "ordered", "expected", "status", "cost"] as const);
  const [first, total, found] = await Promise.all([
    db.shipment.aggregate({ where: { local: false }, _min: { orderDate: true } }),
    db.shipment.count({ where }),
    db.shipment.findMany({ where, include: { supplier: true, lines: true, charges: true }, orderBy: [{ orderDate: "desc" }, { id: "desc" }], ...(sort ? {} : pageWindow(page)) }),
  ]);
  // Sorted by a column: the whole list is sorted, then this page of it is shown.
  const shipments = sort ? slicePage(sortByParam(found, sort, { ref: (s) => s.ref, supplier: (s) => s.supplier.name, ordered: (s) => s.orderDate, expected: (s) => (s.status === "RECEIVED" ? s.arrivalDate : s.eta), status: (s) => s.status, cost: (s) => (sees ? landed(s) : null) }), page) : found;
  const t = await getT();
  const open = await db.shipment.count({ where: { local: false, status: { not: "RECEIVED" } } });

  return (
    <>
      <PageHeader title={t("Import shipments")} subtitle={t("{n} on the way", { n: open })} />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <ListSearch placeholder={t("Search by supplier, shipment or supplier invoice number")} />
        <MonthFilter months={monthsSince(first._min.orderDate)} />
      </div>
      <Card padded={false}>
        <Table
          head={<tr><SortTh by="ref">{t("Shipment")}</SortTh><SortTh by="supplier">{t("Supplier")}</SortTh><SortTh by="ordered" newest>{t("Ordered")}</SortTh><SortTh by="expected" newest>{t("Expected")}</SortTh><SortTh by="status">{t("Status")}</SortTh>{sees && <SortTh by="cost" num>{t("Landed cost (EGP)")}</SortTh>}</tr>}
          empty={search ? t("No shipments match “{text}”.", { text: search }) : t("No shipments yet. Create one when you place an order with a supplier.")}
        >
          {shipments.map((s) => {
            const total = landed(s);
            return (
              <tr key={s.id} className="hover:bg-slate-50">
                <td>
                  <RowLink href={`/shipments/${s.id}`}>{s.ref}</RowLink>
                  {(s.supplierInvoiceNo || s.acidNumber) && (
                    <div className="text-xs text-slate-500">
                      {[s.supplierInvoiceNo && t("Inv. {no}", { no: s.supplierInvoiceNo }), s.acidNumber && t("ACID {no}", { no: s.acidNumber })].filter(Boolean).join(" · ")}
                    </div>
                  )}
                </td>
                <td><NameLink href={`/suppliers/${s.supplierId}`}>{s.supplier.name}</NameLink></td>
                <td>{t.date(s.orderDate)}</td>
                <td>{s.status === "RECEIVED" ? t.date(s.arrivalDate) : t.date(s.eta)}</td>
                <td><StatusBadge status={s.status} /></td>
                {sees && <td className="num">{money(total)}</td>}
              </tr>
            );
          })}
        </Table>
        <Pager total={total} page={page} size={PAGE_SIZE} />
      </Card>
    </>
  );
}
