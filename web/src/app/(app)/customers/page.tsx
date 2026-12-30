import Decimal from "decimal.js";
import { ExportButtons } from "@/components/export-buttons";
import { ActionForm } from "@/components/forms";
import { Share } from "@/components/share";
import { BulkPrint, SelectAllBox, SelectBox } from "@/components/bulk-print";
import { Card, PageHeader, RowLink, Table } from "@/components/ui";
import { money, pct } from "@/lib/format";
import { customerSort } from "@/lib/reports/definitions";
import { customerRanking } from "@/lib/services/rankings";
import { getT } from "@/i18n/server";
import { canSeeMoney } from "@/lib/auth";
import { ListSearch, Pager } from "@/components/list-tools";
import { listHref } from "@/lib/format";
import { nameMatches, PAGE_SIZE, pageParam, queryParam, slicePage } from "@/lib/paging";
import { sortByParam, sortParam } from "@/lib/sorting";
import { SortTh } from "@/components/sort-heading";
import { createCustomer } from "./actions";
import { CustomerFields } from "./fields";

export async function generateMetadata() {
  return { title: (await getT())("Customers") };
}

const SORTS = [
  { key: "sales", label: "Most sales" },
  { key: "margin", label: "Most margin" },
  { key: "balance", label: "Owe most" },
  { key: "overdue", label: "Most overdue" },
  { key: "name", label: "A to Z" },
] as const;

export default async function CustomersPage({ searchParams }: PageProps<"/customers">) {
  const t = await getT();
  const params = await searchParams;
  // A role that hides money sees names only, A to Z: even the order of a sales ranking says something.
  const sees = await canSeeMoney();
  const sort = sees ? customerSort(params.sort) : "name";
  const search = queryParam(params);
  const page = pageParam(params);
  // Each keeps its place in the whole ranking, so a search still shows where it stands.
  const ranking = (await customerRanking(sort)).map((r, i) => ({ ...r, rank: i + 1 }));
  // A column title sorts the list by that column (money columns only for a role that sees money).
  const by = sortParam(params, sees ? (["rank", "name", "sales", "margin", "invoices", "lastInvoice", "balance", "overdue"] as const) : (["name", "invoices", "lastInvoice"] as const));
  const rows = sortByParam(search ? ranking.filter((r) => nameMatches(r.name, search)) : ranking, by, { rank: (r) => r.rank, name: (r) => r.name, sales: (r) => r.sales, margin: (r) => r.margin, invoices: (r) => r.invoices, lastInvoice: (r) => r.lastInvoice, balance: (r) => r.balance, overdue: (r) => r.overdue });
  const shown = slicePage(rows, page);
  const total = (k: "sales" | "margin" | "balance" | "overdue") => rows.reduce((s, r) => s.plus(r[k]), new Decimal(0));
  const pill = (on: boolean) => `rounded-full px-3 py-1 text-sm ${on ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-200"}`;
  const ranked = sort !== "name";

  return (
    <>
      <PageHeader
        title={t("Customers")}
        subtitle={t("{n} customers", { n: rows.length })}
        actions={
          <>
            {sees && <ExportButtons report="customers" query={{ sort }} />}
            <a href="#add" className="inline-flex items-center rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-medium text-white shadow-sm hover:bg-brand-700">{t("Add a customer")}</a>
          </>
        }
      />
      <BulkPrint kind="statements">
      <Card padded={false} className="mb-6">
        <div className="flex flex-wrap items-center gap-1 border-b border-slate-100 p-3">
          {sees && SORTS.map((s) => (
            <a key={s.key} href={listHref("/customers", { sort: s.key === "sales" ? undefined : s.key, q: search || undefined })} className={pill(sort === s.key)}>{t(s.label)}</a>
          ))}
          <div className="ms-2 w-full sm:w-auto"><ListSearch placeholder={t("Search customers by name")} /></div>
          {sees && <span className="ms-auto text-xs text-slate-500">{t("Sales over the last 12 months, balances today")}</span>}
        </div>
        <Table
          head={
            <tr>
              {sees && <th className="w-8"><SelectAllBox ids={shown.map((r) => r.id)} /></th>}
              {ranked && <SortTh by="rank" className="num w-12">#</SortTh>}
              <SortTh by="name">{t("Customer")}</SortTh>
              {sees && <SortTh by="sales" num>{t("Sales (EGP)")}</SortTh>}
              {sees && <SortTh by="margin" num>{t("Margin (EGP)")}</SortTh>}
              <SortTh by="invoices" num>{t("Invoices")}</SortTh>
              <SortTh by="lastInvoice" newest>{t("Last invoice")}</SortTh>
              {sees && <SortTh by="balance" num>{t("Balance (EGP)")}</SortTh>}
              {sees && <SortTh by="overdue" num>{t("Overdue (EGP)")}</SortTh>}
            </tr>
          }
          empty={search ? t("No customers match “{text}”.", { text: search }) : t("No customers yet.")}
          footer={sees && rows.length > 0 && (
            <tr>
              <td />
              {ranked && <td />}
              <td>{t("Total")}</td>
              <td className="num">{money(total("sales"), 0)}</td>
              <td className="num">
                {money(total("margin"), 0)}
                {!total("sales").isZero() && <div className="text-xs font-normal text-slate-500" dir="ltr">{pct(total("margin").div(total("sales")).times(100))}</div>}
              </td>
              <td className="num">{rows.reduce((s, r) => s + r.invoices, 0)}</td>
              <td />
              <td className="num">{money(total("balance"), 0)}</td>
              <td className="num">{money(total("overdue"), 0)}</td>
            </tr>
          )}
        >
          {shown.map((r) => (
            <tr key={r.id}>
              {sees && <td><SelectBox id={r.id} label={r.name} /></td>}
              {ranked && <td className="num text-slate-500">{r.rank}</td>}
              <td><RowLink href={`/customers/${r.id}`}>{r.name}</RowLink></td>
              {sees && <>
              <td className="num">
                {!r.sales.isZero() && money(r.sales, 0)}
                {!r.share.isZero() && <Share value={r.share} />}
              </td>
              <td className={`num ${r.margin.lt(0) ? "text-red-700" : ""}`}>
                {!r.sales.isZero() && (
                  <>
                    {money(r.margin, 0)}
                    <div className="text-xs text-slate-500" dir="ltr">{pct(r.marginPct)}</div>
                  </>
                )}
              </td>
              </>}
              <td className="num">{r.invoices || ""}</td>
              <td className="whitespace-nowrap">{t.date(r.lastInvoice)}</td>
              {sees && <>
              <td className={`num font-medium ${r.balance.lt(0) ? "text-brand-700" : ""}`}>{r.balance.isZero() ? "" : money(r.balance, 0)}</td>
              <td className={`num ${r.overdue.gt(0) ? "font-medium text-red-700" : ""}`}>{r.overdue.isZero() ? "" : money(r.overdue, 0)}</td>
              </>}
            </tr>
          ))}
        </Table>
        <Pager total={rows.length} page={page} size={PAGE_SIZE} />
      </Card>
      </BulkPrint>
      <div id="add" className="max-w-xl scroll-mt-6">
        <Card title={t("Add a customer")}>
          <ActionForm action={createCustomer} resetOnSuccess>
            <CustomerFields />
          </ActionForm>
        </Card>
      </div>
    </>
  );
}

