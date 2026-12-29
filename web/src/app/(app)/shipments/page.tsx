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
import { idsMatching, numberForms, PAGE_SIZE, pageParam, pageWindow, queryParam } from "@/lib/paging";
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
  const [first, total, shipments] = await Promise.all([
    db.shipment.aggregate({ where: { local: false }, _min: { orderDate: true } }),
    db.shipment.count({ where }),
    db.shipment.findMany({ where, include: { supplier: true, lines: true, charges: true }, orderBy: [{ orderDate: "desc" }, { id: "desc" }], ...pageWindow(page) }),
  ]);
  const t = await getT();
  const sees = await canSeeMoney();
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
          head={<tr><th>{t("Shipment")}</th><th>{t("Supplier")}</th><th>{t("Ordered")}</th><th>{t("Expected")}</th><th>{t("Status")}</th>{sees && <th className="num">{t("Landed cost (EGP)")}</th>}</tr>}
          empty={search ? t("No shipments match “{text}”.", { text: search }) : t("No shipments yet. Create one when you place an order with a supplier.")}
        >
          {shipments.map((s) => {
            const goods = s.lines.reduce((sum, l) => sum.plus(new Decimal(l.qty.toString()).times(l.unitPrice.toString())), new Decimal(0)).times(s.fxRate.toString());
            const total = s.charges.filter(addsToCost).reduce((sum, c) => sum.plus(c.amountEgp.toString()), goods);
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
