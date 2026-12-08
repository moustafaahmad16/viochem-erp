import { BulkPrint, SelectAllBox, SelectBox } from "@/components/bulk-print";
import { ButtonLink, Card, PageHeader, RowLink, Table, NameLink } from "@/components/ui";
import { invoiceTotals } from "@/lib/costing";
import { db } from "@/lib/db";
import { listHref, money } from "@/lib/format";
import type { Prisma } from "@prisma/client";
import { getT } from "@/i18n/server";
import { ListSearch, Pager } from "@/components/list-tools";
import { idsMatching, numberForms, PAGE_SIZE, pageParam, pageWindow, queryParam } from "@/lib/paging";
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
  const [total, quotes] = await Promise.all([
    db.quote.count({ where }),
    db.quote.findMany({ where, include: { customer: true, lines: true }, orderBy: [{ date: "desc" }, { id: "desc" }], ...pageWindow(page) }),
  ]);

  return (
    <>
      <PageHeader title={t("Quotations")} actions={<ButtonLink href="/quotes/new">{t("New quotation")}</ButtonLink>} />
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
          head={<tr><th className="w-8"><SelectAllBox ids={quotes.filter((q) => q.lines.length > 0).map((q) => q.id)} /></th><th>{t("Quotation")}</th><th>{t("Customer")}</th><th>{t("Date")}</th><th>{t("Valid until")}</th><th>{t("Status")}</th><th className="num">{t("Total (EGP)")}</th></tr>}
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
