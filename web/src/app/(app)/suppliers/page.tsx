import Decimal from "decimal.js";
import { ExportButtons } from "@/components/export-buttons";
import { ActionForm } from "@/components/forms";
import { Badge, Card, PageHeader, RowLink, Table } from "@/components/ui";
import { money, pct } from "@/lib/format";
import { supplierSort } from "@/lib/reports/definitions";
import { supplierRanking } from "@/lib/services/rankings";
import { Share } from "@/components/share";
import { getT } from "@/i18n/server";
import { canSeeMoney } from "@/lib/auth";
import { ListSearch, Pager } from "@/components/list-tools";
import { listHref } from "@/lib/format";
import { nameMatches, PAGE_SIZE, pageParam, queryParam, slicePage } from "@/lib/paging";
import { sortByParam, sortParam } from "@/lib/sorting";
import { SortTh } from "@/components/sort-heading";
import { createSupplier } from "./actions";
import { SupplierFields } from "./fields";

export async function generateMetadata() {
  return { title: (await getT())("Suppliers") };
}

const SORTS = [
  { key: "purchases", label: "Most bought" },
  { key: "balance", label: "Owed most" },
  { key: "overdue", label: "Most overdue" },
  { key: "name", label: "A to Z" },
] as const;

export default async function SuppliersPage({ searchParams }: PageProps<"/suppliers">) {
  const t = await getT();
  const params = await searchParams;
  // A role that hides money sees names only, A to Z: even the order of a purchases ranking says something.
  const sees = await canSeeMoney();
  const sort = sees ? supplierSort(params.sort) : "name";
  const search = queryParam(params);
  const page = pageParam(params);
  // Each keeps its place in the whole ranking, so a search still shows where it stands.
  const ranking = (await supplierRanking(sort)).map((r, i) => ({ ...r, rank: i + 1 }));
  // A column title sorts the list by that column (money columns only for a role that sees money).
  const by = sortParam(params, sees ? (["rank", "name", "purchases", "shipments", "lastShipment", "onTime", "owe", "overdue"] as const) : (["name", "shipments", "lastShipment", "onTime"] as const));
  const rows = sortByParam(search ? ranking.filter((r) => nameMatches(r.name, search)) : ranking, by, { rank: (r) => r.rank, name: (r) => r.name, purchases: (r) => r.purchases, shipments: (r) => r.shipments, lastShipment: (r) => r.lastShipment, onTime: (r) => r.onTimePct, owe: (r) => r.balance, overdue: (r) => r.overdue });
  const shown = slicePage(rows, page);
  const total = (k: "purchases" | "balance" | "overdue") => rows.reduce((s, r) => s.plus(r[k]), new Decimal(0));
  const pill = (on: boolean) => `rounded-full px-3 py-1 text-sm ${on ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-200"}`;
  const ranked = sort !== "name";

  return (
    <>
      <PageHeader
        title={t("Suppliers")}
        subtitle={t("{n} suppliers", { n: rows.length })}
        actions={
          <>
            {sees && <ExportButtons report="suppliers" query={{ sort }} />}
            <a href="#add" className="inline-flex items-center rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-medium text-white shadow-sm hover:bg-brand-700">{t("Add a supplier")}</a>
          </>
        }
      />
      <Card padded={false} className="mb-6">
        <div className="flex flex-wrap items-center gap-1 border-b border-slate-100 p-3">
          {sees && SORTS.map((s) => (
            <a key={s.key} href={listHref("/suppliers", { sort: s.key === "purchases" ? undefined : s.key, q: search || undefined })} className={pill(sort === s.key)}>{t(s.label)}</a>
          ))}
          <div className="ms-2 w-full sm:w-auto"><ListSearch placeholder={t("Search suppliers by name")} /></div>
          <span className="ms-auto text-xs text-slate-500">{t("Purchases over the last 12 months, balances today")}</span>
        </div>
        <Table
          head={
            <tr>
              {ranked && <SortTh by="rank" className="num w-12">#</SortTh>}
              <SortTh by="name">{t("Supplier")}</SortTh>
              {sees && <SortTh by="purchases" num>{t("Purchases (EGP)")}</SortTh>}
              <SortTh by="shipments" num>{t("Shipments")}</SortTh>
              <SortTh by="lastShipment" newest>{t("Last shipment")}</SortTh>
              <SortTh by="onTime" num>{t("On time")}</SortTh>
              {sees && <SortTh by="owe" num>{t("You owe")}</SortTh>}
              {sees && <SortTh by="overdue" num>{t("Overdue (EGP)")}</SortTh>}
            </tr>
          }
          empty={search ? t("No suppliers match “{text}”.", { text: search }) : t("No suppliers yet.")}
          footer={sees && rows.length > 0 && (
            <tr>
              {ranked && <td />}
              <td>{t("Total")}</td>
              <td className="num">{money(total("purchases"), 0)}</td>
              <td className="num">{rows.reduce((s, r) => s + r.shipments, 0)}</td>
              <td />
              <td />
              <td className="num">{t.egp(money(total("balance"), 0))}</td>
              <td className="num">{money(total("overdue"), 0)}</td>
            </tr>
          )}
        >
          {shown.map((r) => (
            <tr key={r.id}>
              {ranked && <td className="num text-slate-500">{r.rank}</td>}
              <td>
                <RowLink href={`/suppliers/${r.id}`}>{r.name}</RowLink>
                {r.country && <div className="text-xs text-slate-500">{r.country}</div>}
              </td>
              {sees && <td className="num">
                {!r.purchases.isZero() && money(r.purchases, 0)}
                {!r.share.isZero() && <Share value={r.share} />}
              </td>}
              <td className="num">{r.shipments || ""}</td>
              <td className="whitespace-nowrap">{t.date(r.lastShipment)}</td>
              <td className="num">
                {r.onTimePct == null ? "" : (
                  <span title={r.avgDaysLate ? t("{n} days late on average", { n: r.avgDaysLate.toFixed(0) }) : undefined}>
                    <Badge color={r.onTimePct >= 80 ? "green" : r.onTimePct >= 50 ? "amber" : "red"}>{pct(r.onTimePct)}</Badge>
                  </span>
                )}
              </td>
              {sees && <>
              <td className="num whitespace-nowrap font-medium">
                {r.balances.map((b) => (
                  <div key={b.currency} className={b.balance.lt(0) ? "text-brand-700" : ""}>{b.currency} {money(b.balance, 0)}</div>
                ))}
              </td>
              <td className={`num ${r.overdue.gt(0) ? "font-medium text-red-700" : ""}`}>{r.overdue.isZero() ? "" : money(r.overdue, 0)}</td>
              </>}
            </tr>
          ))}
        </Table>
        <Pager total={rows.length} page={page} size={PAGE_SIZE} />
        {sees && <p className="border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
          {t("Purchases are in EGP at each shipment's rate. Owed and overdue totals use the latest shipment rate. On time counts shipments that arrived by their ETA.")}
        </p>}
      </Card>
      <div id="add" className="max-w-xl scroll-mt-6">
        <Card title={t("Add a supplier")}>
          <ActionForm action={createSupplier} resetOnSuccess>
            <SupplierFields t={t} money={sees} />
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
