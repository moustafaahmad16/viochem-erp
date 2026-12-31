import { ExportButtons } from "@/components/export-buttons";
import { canSeeMoney } from "@/lib/auth";
import { Badge, Card, PageHeader, RowLink, Table } from "@/components/ui";
import { money, qty } from "@/lib/format";
import { defaultDir, listProducts, MOVEMENT_LABEL, MOVEMENT_MEANING, MOVEMENTS, type ProductSort } from "@/lib/reports/definitions";
import { productMovement, type Movement } from "@/lib/services/rankings";
import { Share } from "@/components/share";
import { getT } from "@/i18n/server";
import { ListSearch, Pager } from "@/components/list-tools";
import { PAGE_SIZE, pageParam, slicePage } from "@/lib/paging";
import { identifierHeading, productSearchHint } from "@/lib/industry";
import { getIndustry } from "@/lib/services/industry";

export async function generateMetadata() {
  return { title: (await getT())("Products") };
}

const MOVEMENT_COLOR: Record<Movement, "green" | "blue" | "amber" | "gray"> = { fast: "green", medium: "blue", slow: "amber", none: "gray" };
/** Nothing to show: a faint dash, so the row still reads across. Its cell is marked with blank(), so a phone leaves the line out. */
const Blank = () => <span className="text-slate-300">—</span>;
const blank = (nothing: boolean) => (nothing ? { "data-blank": "" } : {});
const MOVEMENT_DOT: Record<Movement, string> = { fast: "bg-emerald-500", medium: "bg-blue-500", slow: "bg-amber-500", none: "bg-slate-400" };

export default async function ProductsPage({ searchParams }: PageProps<"/products">) {
  const t = await getT();
  const raw = await searchParams;
  // A role that hides money: no sales value, and no sorting by it either.
  const sees = await canSeeMoney();
  const industry = await getIndustry();
  const idHeading = identifierHeading(industry);
  const sp = !sees && raw.sort === "revenue" ? { ...raw, sort: undefined } : raw;
  const q = String(sp.q ?? "").trim();
  const { rows: items, sort, dir, movement, counts } = listProducts(await productMovement(), sp);
  const total = MOVEMENTS.reduce((n, m) => n + (counts[m] ?? 0), 0);
  const query = { q: q || undefined, sort: sort === "name" ? undefined : sort, dir: dir === defaultDir(sort) ? undefined : dir, m: movement ?? undefined };
  const link = (change: Partial<typeof query>) => {
    const next = { ...query, ...change };
    return `/products?${new URLSearchParams(Object.entries(next).filter(([, v]) => v) as [string, string][])}`;
  };
  // A column heading sorts by it; a second click turns the order round.
  const heading = (key: ProductSort, label: string, num = false) => {
    const on = sort === key;
    const nextDir = on ? (dir === "asc" ? "desc" : "asc") : defaultDir(key);
    return (
      <th className={num ? "num whitespace-normal" : undefined} aria-sort={on ? (dir === "asc" ? "ascending" : "descending") : undefined}>
        <a href={link({ sort: key === "name" ? undefined : key, dir: nextDir === defaultDir(key) ? undefined : nextDir })} className={`inline-flex items-center gap-1 hover:text-slate-900 ${on ? "text-slate-900" : ""}`}>
          {label}
          <span aria-hidden className={on ? "" : "text-slate-300"}>{on ? (dir === "asc" ? "▲" : "▼") : "↕"}</span>
        </a>
      </th>
    );
  };
  const chip = (on: boolean) => `inline-flex items-center gap-1 rounded-full px-3 py-1 text-sm ring-1 ring-inset ${on ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-100"}`;

  return (
    <>
      <PageHeader
        title={t("Products")}
        subtitle={t("{n} products", { n: items.length })}
        actions={
          <>
            <ExportButtons report="products" query={query} />
          </>
        }
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-3">
          <ListSearch placeholder={t(productSearchHint(industry))} />
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t("Movement")}>
            <a href={link({ m: undefined })} className={chip(!movement)}>{t("All")} · {total}</a>
            {MOVEMENTS.map((m) => (
              <a key={m} href={link({ m: movement === m ? undefined : m })} className={chip(movement === m)} title={t(MOVEMENT_MEANING[m])}>
                <span className={`size-2 rounded-full ${MOVEMENT_DOT[m]}`} aria-hidden />
                {t(MOVEMENT_LABEL[m])} · {counts[m] ?? 0}
              </a>
            ))}
          </div>
        </div>
        <details className="border-b border-slate-100 px-4 py-2 text-sm text-slate-600">
          <summary className="cursor-pointer text-brand-700">{t("What do fast, medium and slow mean?")}</summary>
          <p className="mt-2">{t("Every product is ranked by its sales value over the last 12 months, best seller first, adding up each one's share of all sales.")}</p>
          <ul className="mt-1 space-y-1">
            {MOVEMENTS.map((m) => (
              <li key={m}><Badge color={MOVEMENT_COLOR[m]}>{t(MOVEMENT_LABEL[m])}</Badge> {t(MOVEMENT_MEANING[m])}</li>
            ))}
          </ul>
        </details>
        <Table
          head={
            <tr>
              {sort === "movement" && <th className="num">#</th>}
              {heading("code", t("Code"))}
              {heading("name", t("Product"))}
              {idHeading && heading("cas", idHeading === "CAS" ? "CAS" : t(idHeading))}
              {heading("movement", t("Movement"))}
              {heading("qty", t("Sold in 12 months"), true)}
              {sees && heading("revenue", t("Sales (EGP)"), true)}
              {heading("rate", t("Sold per month"), true)}
              {heading("lastSale", t("Last sale"))}
              {heading("stock", t("In stock"), true)}
            </tr>
          }
          empty={q || movement ? t("No products match.") : t("No products yet. Add your first product to get started.")}
        >
          {slicePage(items, pageParam(sp)).map((i) => (
            <tr key={i.itemId} className="hover:bg-slate-50">
              {sort === "movement" && <td className="num text-slate-500">{i.rank ?? ""}</td>}
              <td className="whitespace-nowrap font-mono text-xs text-slate-600" dir="ltr">{i.code}</td>
              <td className="[overflow-wrap:normal]! lg:min-w-40 xl:min-w-56">
                <RowLink href={`/products/${i.itemId}`}><bdi>{i.name}</bdi></RowLink>
                {!i.active && <span className="ms-2"><Badge>{t("Inactive")}</Badge></span>}
                {i.publicName && i.publicName !== i.name && <div className="text-xs text-slate-600" dir="ltr">{t("Public name")}: <bdi>{i.publicName}</bdi></div>}
                {i.otherNames && <div className="text-xs text-slate-500">{i.otherNames.split("\n").join(" · ")}</div>}
              </td>
              {idHeading && <td className="text-slate-600">
                {/* A product with more than one CAS number: one under the other, each kept whole. */}
                {i.cas?.split(/,\s*/).map((c) => <div key={c} className="whitespace-nowrap">{c}</div>)}
                {i.brand && <div>{i.brand}</div>}
                {i.modelNo && <div className="whitespace-nowrap font-mono text-xs" dir="ltr">{i.modelNo}</div>}
              </td>}
              <td className="whitespace-nowrap"><Badge color={MOVEMENT_COLOR[i.movement]}>{t(MOVEMENT_LABEL[i.movement])}</Badge></td>
              <td className="num" {...blank(i.qty.isZero())}>{i.qty.isZero() ? <Blank /> : `${qty(i.qty)} ${t(i.unit)}`}</td>
              {sees && <td className="num" {...blank(i.revenue.isZero())}>
                {i.revenue.isZero() ? <Blank /> : money(i.revenue, 0)}
                {!i.share.isZero() && <Share value={i.share} />}
              </td>}
              <td className="num" {...blank(i.monthlyRate.isZero())}>{i.monthlyRate.isZero() ? <Blank /> : `${qty(i.monthlyRate.toDecimalPlaces(1))} ${t(i.unit)}`}</td>
              <td className="whitespace-nowrap" {...blank(!i.lastSale)}>{i.lastSale ? t.date(i.lastSale) : <Blank />}</td>
              <td className="num whitespace-nowrap">
                {qty(i.onHand)} {t(i.unit)}
                {i.coverMonths && <div className={`text-xs ${i.coverMonths.lt(1) ? "font-medium text-amber-700" : "text-slate-500"}`}>{i.coverMonths.toDecimalPlaces(1).eq(1) ? t("1 month") : t("{n} months", { n: qty(i.coverMonths.toDecimalPlaces(1)) })}</div>}
              </td>
            </tr>
          ))}
        </Table>
        <Pager total={items.length} page={pageParam(sp)} size={PAGE_SIZE} />
        <p className="border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
          {t("Sold per month: the last 6 full months, divided by 6, net of returns.")}
        </p>
      </Card>
    </>
  );
}
