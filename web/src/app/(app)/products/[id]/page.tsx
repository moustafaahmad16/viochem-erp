import { notFound } from "next/navigation";
import { canSeeMoney } from "@/lib/auth";
import { publicName, splitNames } from "@/lib/names";
import { ActionForm } from "@/components/forms";
import { ExportButtons } from "@/components/export-buttons";
import { Badge, ButtonLink, Card, PageHeader, RowLink, Stat, Table } from "@/components/ui";
import { db } from "@/lib/db";
import { money, pct, qty } from "@/lib/format";
import { productAnalysis, productHistory } from "@/lib/services/product";
import { MovementsTable, toMoveRows } from "@/components/movements-table";
import { getT } from "@/i18n/server";
import type { T } from "@/i18n/core";
import { updateItem } from "../actions";
import { ItemFields } from "../item-form";
import { getIndustry } from "@/lib/services/industry";
import { productTag } from "@/lib/industry";
import { batchName } from "@/lib/services/batches";
import { availability, NOTHING, reservationsFor } from "@/lib/services/reservations";

const TABS = [
  { key: "", label: "Analysis" },
  { key: "movements", label: "Movements" },
  { key: "lots", label: "Batches and details" },
] as const;

export default async function ProductPage({ params, searchParams }: PageProps<"/products/[id]">) {
  const t = await getT();
  const id = Number((await params).id);
  const tab = String((await searchParams).tab ?? "");
  const sees = await canSeeMoney();
  const item = await db.item.findUnique({
    where: { id },
    include: { lots: { orderBy: { receivedDate: "desc" }, include: { shipmentLine: { include: { shipment: true } } } } },
  });
  if (!item) notFound();
  const onHand = item.lots.reduce((s, l) => s + Number(l.qtyOnHand), 0);
  const [held, reservations] = await Promise.all([availability([item.id]).then((m) => m.get(item.id) ?? NOTHING), reservationsFor(item.id)]);
  const unit = t(item.unit);
  const pill = (active: boolean) => `rounded-full px-3 py-1 text-sm ${active ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-200"}`;

  const others = splitNames(item.otherNames);
  return (
    <>
      <PageHeader
        title={item.name}
        subtitle={<><div className="mb-1">{t("Customers see")}: <bdi dir="ltr" className="font-medium text-slate-700">{publicName(item)}</bdi>{!item.publicName && <> ({t("no public name yet, so the internal name is used")})</>}</div>{others.length > 0 && <div className="mb-1">{t("Also known as")}: {others.join(" · ")}</div>}{item.code}{productTag(item) && <> · {productTag(item)}</>}{item.specs && <> · {item.specs}</>}{item.hsCode && <> · HS {item.hsCode}</>} · {t("{qty} in stock", { qty: `${qty(onHand)} ${unit}` })}{held.reserved.gt(0) && <> · <span className="font-medium text-amber-700">{t("{qty} reserved", { qty: `${qty(held.reserved)} ${unit}` })}</span> · {t("{qty} free", { qty: `${qty(held.free)} ${unit}` })}</>}</>}
        back={{ href: "/products", label: t("Products") }}
        actions={
          <>
            {tab === "movements" && <ExportButtons report="product-moves" query={{ id: String(item.id) }} />}
            {sees && <ButtonLink href={`/stock/opening?item=${item.id}`} variant="secondary">{t("Add opening stock")}</ButtonLink>}
          </>
        }
      />
      <div className="mb-6 flex w-fit gap-1 rounded-lg border border-slate-200 bg-white p-1">
        {TABS.map((x) => (
          <a key={x.key} href={`/products/${item.id}${x.key ? `?tab=${x.key}` : ""}`} className={pill(tab === x.key)}>{t(x.label)}</a>
        ))}
      </div>

      {reservations.length > 0 && (
        <Card title={t("Reserved for customers")} actions={<span className="text-sm text-slate-500">{t("{qty} reserved", { qty: `${qty(held.reserved)} ${unit}` })} · {t("{qty} free", { qty: `${qty(held.free)} ${unit}` })}</span>} padded={false} className="mb-6">
          <Table head={<tr><th>{t("Reserved by")}</th><th>{t("Customer")}</th><th>{t("Date")}</th><th>{t("Until")}</th><th className="num">{t("Qty")}</th></tr>}>
            {reservations.map((r) => (
              <tr key={r.key}>
                <td><RowLink href={r.href}>{r.kind === "quote" ? t("Quotation {number}", { number: r.number }) : r.kind === "delivery" ? t("Delivery note {no}", { no: r.number }) : r.number.startsWith("DRAFT-") ? t("Draft invoice") : t("Draft invoice {number}", { number: r.number })}</RowLink></td>
                <td>{r.customer}</td>
                <td>{t.date(r.date)}</td>
                <td>{r.kind === "quote" ? t.date(r.until) : r.kind === "delivery" ? t("Until invoiced") : t("Until posted")}</td>
                <td className="num">{qty(r.qty)} {unit}</td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      {tab === "movements" ? (
        <Movements itemId={item.id} unit={unit} t={t} sees={sees} />
      ) : tab === "lots" ? (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card title={t("Batches")} className="lg:col-span-3" padded={false}>
            <Table head={<tr><th>{t("Batch")}</th><th>{t("Received")}</th><th>{t("Expiry")}</th><th className="num">{t("On hand")}</th>{sees && <th className="num">{t("Cost / {unit}", { unit })}</th>}</tr>} empty={t("No stock received yet.")}>
              {item.lots.map((l) => (
                <tr key={l.id}>
                  <td>
                    <RowLink href={`/stock/batches/${l.id}`}>{batchName(l)}</RowLink>
                    <div className="text-xs text-slate-500">{l.shipmentLine ? l.shipmentLine.shipment.ref : t("Opening stock")}</div>
                  </td>
                  <td>{t.date(l.receivedDate)}</td>
                  <td>{t.date(l.expiryDate)}</td>
                  <td className="num">{Number(l.qtyOnHand) > 0 ? qty(l.qtyOnHand) : <Badge>{t("Used up")}</Badge>}</td>
                  {sees && <td className="num">{money(l.unitCostEgp)}</td>}
                </tr>
              ))}
            </Table>
          </Card>
          <Card title={t("Details")} className="lg:col-span-2">
            <ActionForm action={updateItem.bind(null, item.id)}>
              <ItemFields item={item} t={t} industry={await getIndustry()} />
            </ActionForm>
          </Card>
        </div>
      ) : (
        <Analysis itemId={item.id} unit={unit} t={t} sees={sees} />
      )}
    </>
  );
}

/** `sees` false for a role that hides money: quantities, cover and customers only, without a price, cost or margin. */
async function Analysis({ itemId, unit, t, sees }: { itemId: number; unit: string; t: T; sees: boolean }) {
  const [a, history] = await Promise.all([productAnalysis(itemId), productHistory(itemId)]);
  const avgCost = history.at(-1)?.avgCost;
  const month = (d: Date) => t.date(d).slice(3);
  const top = a.months.reduce((m, r) => (r.revenue.gt(m) ? r.revenue : m), a.months[0].revenue);
  const low = a.minQty !== null && a.onHand.lte(a.minQty);
  const margin = (v: { isNeg(): boolean }, text: string) => <span className={v.isNeg() ? "text-red-700" : ""}>{text}</span>;

  return (
    <div className="space-y-6">
      <p className="text-sm text-slate-500">{sees ? t("Sales from {from} to {to}, net of returns and price allowances.", { from: t.date(a.from), to: t.date(a.to) }) : t("Sales from {from} to {to}, net of returns.", { from: t.date(a.from), to: t.date(a.to) })}</p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Stat
          label={t("On hand")}
          value={`${qty(a.onHand)} ${unit}`}
          hint={<>{sees && t("Worth EGP {amount} at batch cost", { amount: money(a.stockValue) })}{a.onOrder.gt(0) && <>{sees && " · "}{t("{qty} ordered or on the way", { qty: `${qty(a.onOrder)} ${unit}` })}</>}</>}
          tone={low ? "warn" : "default"}
        />
        {sees && <Stat
          label={t("Average cost / {unit}", { unit })}
          value={avgCost ? t.egp(money(avgCost)) : "—"}
          hint={a.lastPurchase ? t("Last bought {date} at EGP {cost}", { date: t.date(a.lastPurchase.date), cost: money(a.lastPurchase.landedCost) }) : t("Weighted average of everything bought")}
        />}
        <Stat
          label={t("Stock cover")}
          value={a.coverMonths ? t("{n} months", { n: a.coverMonths.toDecimalPlaces(1).toString() }) : "—"}
          hint={a.monthlyRate.gt(0) ? t("Selling about {qty} a month (last 6 full months ÷ 6)", { qty: `${qty(a.monthlyRate.toDecimalPlaces(1))} ${unit}` }) : t("Nothing sold in the last 6 full months")}
          tone={a.coverMonths && a.coverMonths.lt(2) ? "warn" : "default"}
        />
        {!sees && <Stat label={t("Sold, last 12 months")} value={`${qty(a.sales.qty)} ${unit}`} hint={a.lastSale ? t("Last sold {date}", { date: t.date(a.lastSale) }) : t("Not sold in the last 12 months")} />}
        {sees && <>
        <Stat label={t("Sales, last 12 months")} value={t.egp(money(a.sales.revenue, 0))} hint={t("{qty} sold", { qty: `${qty(a.sales.qty)} ${unit}` })} />
        <Stat
          label={t("Gross margin")}
          value={a.sales.revenue.isZero() ? "—" : pct(a.sales.marginPct)}
          hint={t("EGP {amount} over the cost of the batches sold", { amount: money(a.sales.margin, 0) })}
          tone={a.sales.margin.isNeg() ? "warn" : a.sales.revenue.isZero() ? "default" : "good"}
        />
        <Stat
          label={t("Average selling price")}
          value={a.sales.qty.isZero() ? "—" : t.egp(money(a.sales.avgPrice))}
          hint={a.lastSale ? t("Last sold {date}", { date: t.date(a.lastSale) }) : t("Not sold in the last 12 months")}
        />
        </>}
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-5">
        <Card title={t("Sales by month")} className="lg:col-span-3" padded={false}>
          <Table head={<tr><th>{t("Month")}</th><th className="num">{t("Qty")}</th>{sees && <><th className="num">{t("Sales (EGP)")}</th><th className="w-1/4"></th><th className="num">{t("Margin")}</th></>}</tr>}>
            {[...a.months].reverse().map((m) => (
              <tr key={m.month.toISOString()} className={m.qty.isZero() && m.revenue.isZero() ? "text-slate-400" : ""}>
                <td className="whitespace-nowrap">{month(m.month)}</td>
                <td className="num">{m.qty.isZero() ? "" : qty(m.qty)}</td>
                {sees && <>
                <td className="num">{m.revenue.isZero() ? "" : money(m.revenue, 0)}</td>
                <td>
                  {top.gt(0) && m.revenue.gt(0) && <div className="h-2 rounded-full bg-brand-500" style={{ width: `${m.revenue.div(top).times(100).toFixed(1)}%` }} />}
                </td>
                <td className="num">{m.revenue.isZero() ? "" : margin(m.margin, pct(m.marginPct))}</td>
                </>}
              </tr>
            ))}
          </Table>
        </Card>
        <Card title={t("Top customers")} className="lg:col-span-2" padded={false}>
          <Table head={<tr><th>{t("Customer")}</th><th className="num">{t("Qty")}</th>{sees && <><th className="num">{t("Sales (EGP)")}</th><th className="num">{t("Margin")}</th></>}</tr>} empty={t("Not sold in the last 12 months")}>
            {a.customers.map((c) => (
              <tr key={c.id}>
                <td><RowLink href={`/customers/${c.id}`}>{c.name}</RowLink></td>
                <td className="num">{qty(c.qty)}</td>
                {sees && <td className="num">{money(c.revenue, 0)}</td>}
                {sees && <td className="num">{margin(c.margin, pct(c.marginPct))}</td>}
              </tr>
            ))}
          </Table>
        </Card>
      </div>

      <Card title={sees ? t("Buying prices") : t("Purchases")} padded={false}>
        <Table
          head={<tr><th>{t("Received")}</th><th>{t("Shipment")}</th><th>{t("Supplier")}</th><th className="num">{t("Qty")}</th>{sees && <><th className="num">{t("Price")}</th><th className="num">{t("Landed cost / {unit}", { unit })}</th><th className="num">{t("Price change")}</th></>}</tr>}
          empty={t("No stock received yet.")}
        >
          {a.purchases.map((p) => (
            <tr key={p.lotId}>
              <td className="whitespace-nowrap">{t.date(p.date)}</td>
              <td>{p.shipment ? <RowLink href={`/shipments/${p.shipment.id}`}>{p.shipment.ref}</RowLink> : <RowLink href={`/stock/batches/${p.lotId}`}>{t("Opening stock")}</RowLink>}</td>
              <td>{p.supplier && <RowLink href={`/suppliers/${p.supplier.id}`}>{p.supplier.name}</RowLink>}</td>
              <td className="num">{qty(p.qty)}</td>
              {sees && <>
              <td className="num whitespace-nowrap">{p.currency} {money(p.unitPrice)}</td>
              <td className="num">{t.egp(money(p.landedCost))}</td>
              <td className="num">{p.change === null || p.change.isZero() ? "" : <span dir="ltr" className={p.change.gt(0) ? "text-red-700" : "text-emerald-700"}>{p.change.gt(0) ? "+" : ""}{pct(p.change)}</span>}</td>
              </>}
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}

async function Movements({ itemId, unit, t, sees }: { itemId: number; unit: string; t: T; sees: boolean }) {
  const rows = toMoveRows(await productHistory(itemId));
  return (
    <Card
      title={t("All movements")}
      padded={false}
      actions={sees && <span className="text-xs text-slate-500">{t("The average cost changes only when stock is bought. Margins use the real cost of each batch.")}</span>}
    >
      <MovementsTable rows={rows} unit={unit} t={t} money={sees} />
    </Card>
  );
}
