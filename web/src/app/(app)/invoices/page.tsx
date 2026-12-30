import { BulkPrint, SelectAllBox, SelectBox } from "@/components/bulk-print";
import { Card, PageHeader, RowLink, Table, NameLink } from "@/components/ui";
import { invoiceTotals } from "@/lib/costing";
import { db } from "@/lib/db";
import { MonthFilter } from "@/components/month-filter";
import { monthRange, monthsSince } from "@/lib/dates";
import { listHref, money } from "@/lib/format";
import { getT } from "@/i18n/server";
import { ListSearch, Pager } from "@/components/list-tools";
import { idsMatching, numberForms, PAGE_SIZE, pageParam, pageWindow, queryParam, slicePage } from "@/lib/paging";
import { sortByParam, sortParam } from "@/lib/sorting";
import { SortTh } from "@/components/sort-heading";
import type { Prisma } from "@prisma/client";
import { EtaBadge, InvoiceKindBadge, InvoiceNumber, InvoiceStatusBadge } from "./status";

export async function generateMetadata() {
  return { title: (await getT())("Invoices") };
}

const FILTERS = [
  { key: "", label: "All" },
  { key: "DRAFT", label: "Drafts" },
  { key: "POSTED", label: "Posted" },
  { key: "CANCELLED", label: "Cancelled" },
] as const;

const KINDS = [
  { key: "", label: "Both kinds" },
  { key: "TAXED", label: "Taxed" },
  { key: "NON_TAXED", label: "Non-taxed" },
] as const;

export default async function InvoicesPage({ searchParams }: PageProps<"/invoices">) {
  const t = await getT();
  const params = await searchParams;
  const status = String(params.status ?? "");
  const kind = params.kind === "TAXED" || params.kind === "NON_TAXED" ? params.kind : "";
  const month = String(params.month ?? "");
  const range = monthRange(month);
  const q = queryParam(params);
  const page = pageParam(params);
  const where: Prisma.InvoiceWhereInput = { ...(status ? { status: status as "DRAFT" | "POSTED" | "CANCELLED" } : {}), ...(kind ? { kind } : {}), ...(range ? { date: range } : {}) };
  if (q) {
    // The customer's name, the invoice number or the delivery note number it was made from.
    const customers = idsMatching(await db.customer.findMany({ select: { id: true, name: true } }), q);
    where.OR = [{ customerId: { in: customers } }, ...numberForms(q).flatMap((n) => [{ number: { contains: n } }, { deliveryNoteNo: { contains: n } }])];
  }
  // Sorted by a column: the whole list is sorted, then this page of it is shown.
  const sort = sortParam(params, ["number", "customer", "kind", "date", "deliveryNote", "status", "eta", "total"] as const);
  const [first, total, found] = await Promise.all([
    db.invoice.aggregate({ _min: { date: true } }),
    db.invoice.count({ where }),
    db.invoice.findMany({ where, include: { customer: true, lines: true }, orderBy: [{ date: "desc" }, { id: "desc" }], ...(sort ? {} : pageWindow(page)) }),
  ]);
  const due = (i: (typeof found)[number]) => invoiceTotals(i.lines, i.vatRate.toString(), i.whtRate.toString()).due;
  const invoices = sort
    ? slicePage(sortByParam(found, sort, { number: (i) => i.number, customer: (i) => i.customer.name, kind: (i) => i.kind, date: (i) => i.date, deliveryNote: (i) => i.deliveryNoteNo, status: (i) => i.status, eta: (i) => (i.kind === "TAXED" && i.status !== "DRAFT" ? i.etaStatus : null), total: due }), page)
    : found;

  return (
    <>
      <PageHeader title={t("Sales invoices")} />
      <div className="mb-3 flex flex-wrap items-center gap-1">
        {FILTERS.map((f) => (
          <a
            key={f.key}
            href={listHref("/invoices", { status: f.key, kind: kind || undefined, month: range ? month : undefined, q: q || undefined })}
            className={`rounded-full px-3 py-1 text-sm ${status === f.key ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-200"}`}
          >
            {t(f.label)}
          </a>
        ))}
        <span className="mx-2 h-5 w-px bg-slate-300" />
        {KINDS.map((k) => (
          <a
            key={k.key}
            href={listHref("/invoices", { status: status || undefined, kind: k.key || undefined, month: range ? month : undefined, q: q || undefined })}
            className={`rounded-full px-3 py-1 text-sm ${kind === k.key ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-200"}`}
          >
            {t(k.label)}
          </a>
        ))}
        <div className="ms-auto"><MonthFilter months={monthsSince(first._min.date)} /></div>
      </div>
      <div className="mb-3"><ListSearch placeholder={t("Search by customer, invoice or delivery note number")} /></div>
      <BulkPrint kind="invoices">
      <Card padded={false}>
        <Table
          head={<tr><th className="w-8"><SelectAllBox ids={invoices.filter((i) => i.status !== "DRAFT").map((i) => i.id)} /></th><SortTh by="number">{t("Invoice")}</SortTh><SortTh by="customer">{t("Customer")}</SortTh><SortTh by="kind">{t("Type")}</SortTh><SortTh by="date" newest>{t("Date")}</SortTh><SortTh by="deliveryNote">{t("Delivery note no.")}</SortTh><SortTh by="status">{t("Status")}</SortTh><SortTh by="eta">{t("E-invoice")}</SortTh><SortTh by="total" num>{t("Total (EGP)")}</SortTh></tr>}
          empty={q ? t("No invoices match “{text}”.", { text: q }) : t("No invoices here.")}
        >
          {invoices.map((i) => (
            <tr key={i.id} className="hover:bg-slate-50">
              <td><SelectBox id={i.id} disabled={i.status === "DRAFT" && t("Drafts can't be printed.")} label={i.number} /></td>
              <td><RowLink href={`/invoices/${i.id}`}><InvoiceNumber number={i.number} /></RowLink></td>
              <td><NameLink href={`/customers/${i.customerId}`}>{i.customer.name}</NameLink></td>
              <td><InvoiceKindBadge kind={i.kind} /></td>
              <td>{t.date(i.date)}</td>
              <td>{i.deliveryNoteNo}</td>
              <td><InvoiceStatusBadge status={i.status} /></td>
              <td>{i.status !== "DRAFT" && (i.kind === "TAXED" ? <EtaBadge status={i.etaStatus} /> : <span className="text-xs text-slate-400">—</span>)}</td>
              <td className="num">
                {money(due(i))}
                {i.whtRate.gt(0) && <div className="text-xs text-slate-500">{t("after {rate}% WHT", { rate: i.whtRate.toString() })}</div>}
              </td>
            </tr>
          ))}
        </Table>
        <Pager total={total} page={page} size={PAGE_SIZE} />
      </Card>
      </BulkPrint>
    </>
  );
}
