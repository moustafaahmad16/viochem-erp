import type { Prisma } from "@prisma/client";
import { canSeeMoney } from "@/lib/auth";
import { Card, NameLink, PageHeader, RowLink, Table } from "@/components/ui";
import { MonthFilter } from "@/components/month-filter";
import { ListSearch, Pager } from "@/components/list-tools";
import { supplierBill } from "@/lib/costing";
import { db } from "@/lib/db";
import { monthRange, monthsSince } from "@/lib/dates";
import { getT } from "@/i18n/server";
import { idsMatching, numberForms, PAGE_SIZE, pageParam, pageWindow, queryParam } from "@/lib/paging";
import { money } from "@/lib/format";
import { StatusBadge } from "../shipments/status";

export async function generateMetadata() {
  return { title: (await getT())("Local purchases") };
}

/** Goods bought from suppliers in Egypt, in EGP: ordered, received into stock, then paid. Each opens on its own page. */
export default async function LocalPurchasesPage({ searchParams }: PageProps<"/local-purchases">) {
  const params = await searchParams;
  const range = monthRange(String(params.month ?? ""));
  const search = queryParam(params);
  const page = pageParam(params);
  const where: Prisma.ShipmentWhereInput = { local: true, ...(range ? { orderDate: range } : {}) };
  if (search) {
    const suppliers = idsMatching(await db.supplier.findMany({ select: { id: true, name: true } }), search);
    where.OR = [{ supplierId: { in: suppliers } }, ...numberForms(search).flatMap((n) => [{ ref: { contains: n } }, { supplierInvoiceNo: { contains: n } }])];
  }
  const [first, total, purchases, waiting] = await Promise.all([
    db.shipment.aggregate({ where: { local: true }, _min: { orderDate: true } }),
    db.shipment.count({ where }),
    db.shipment.findMany({ where, include: { supplier: true, lines: true }, orderBy: [{ orderDate: "desc" }, { id: "desc" }], ...pageWindow(page) }),
    db.shipment.count({ where: { local: true, status: { not: "RECEIVED" } } }),
  ]);
  const t = await getT();
  const sees = await canSeeMoney();

  return (
    <>
      <PageHeader title={t("Local purchases")} subtitle={t("{n} waiting to be received", { n: waiting })} />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <ListSearch placeholder={t("Search by supplier, purchase or supplier invoice number")} />
        <MonthFilter months={monthsSince(first._min.orderDate)} />
      </div>
      <Card padded={false}>
        <Table
          head={<tr><th>{t("Purchase")}</th><th>{t("Supplier")}</th><th>{t("Ordered")}</th><th>{t("Received")}</th><th>{t("Status")}</th>{sees && <th className="num">{t("Total with VAT (EGP)")}</th>}</tr>}
          empty={search ? t("No local purchases match “{text}”.", { text: search }) : t("No local purchases yet. Add one when you buy from a supplier in Egypt.")}
        >
          {purchases.map((p) => (
            <tr key={p.id} className="hover:bg-slate-50">
              <td>
                <RowLink href={`/shipments/${p.id}`}>{p.ref}</RowLink>
                {p.supplierInvoiceNo && <div className="text-xs text-slate-500">{t("Inv. {no}", { no: p.supplierInvoiceNo })}</div>}
              </td>
              <td><NameLink href={`/suppliers/${p.supplierId}`}>{p.supplier.name}</NameLink></td>
              <td>{t.date(p.orderDate)}</td>
              <td>{t.date(p.arrivalDate)}</td>
              <td><StatusBadge status={p.status} /></td>
              {sees && <td className="num">{money(supplierBill(p).total)}</td>}
            </tr>
          ))}
        </Table>
        <Pager total={total} page={page} size={PAGE_SIZE} />
      </Card>
    </>
  );
}
