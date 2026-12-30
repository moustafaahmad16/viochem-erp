import { availability, NOTHING } from "@/lib/services/reservations";
import { canSeeMoney } from "@/lib/auth";
import Decimal from "decimal.js";
import { Badge, ButtonLink, Card, PageHeader, RowLink, Table } from "@/components/ui";
import { addDays, today } from "@/lib/dates";
import { getT } from "@/i18n/server";
import { money, qty } from "@/lib/format";
import { lowStock } from "@/lib/services/alerts";
import { stockSummary } from "@/lib/services/reports";

export async function generateMetadata() {
  return { title: (await getT())("Stock on hand") };
}

export default async function StockPage() {
  const t = await getT();
  const [rows, low, held, sees] = await Promise.all([stockSummary(), lowStock(), availability(), canSeeMoney()]);
  const lowIds = new Set(low.map((r) => r.itemId));
  const total = rows.reduce((sum, r) => sum.plus(r.value), new Decimal(0));
  const soon = addDays(today(), 90);
  // Quantities are only added up within one unit: kilos and litres never go in one figure.
  const byUnit = new Map<string, { onHand: Decimal; reserved: Decimal; free: Decimal }>();
  for (const r of rows) {
    const a = held.get(r.itemId) ?? NOTHING;
    const u = byUnit.get(r.unit) ?? { onHand: new Decimal(0), reserved: new Decimal(0), free: new Decimal(0) };
    byUnit.set(r.unit, { onHand: u.onHand.plus(r.qty), reserved: u.reserved.plus(a.reserved), free: u.free.plus(a.free) });
  }
  const unitTotals = [...byUnit.entries()];

  return (
    <>
      <PageHeader
        title={t("Stock on hand")}
        subtitle={sees ? <>{t("Valued at landed cost:")} <span className="font-semibold text-slate-800">{t.egp(money(total))}</span></> : t("{n} products", { n: rows.length })}
        actions={
          <>
            {low.length > 0 && <ButtonLink href="/reports/low-stock" variant="secondary">{t("{n} running low", { n: low.length })}</ButtonLink>}
            {sees && <ButtonLink href="/stock/opening" variant="secondary">{t("Add opening stock")}</ButtonLink>}
          </>
        }
      />
      <Card padded={false}>
        <Table
          head={<tr><th>{t("Product")}</th><th className="num">{t("On hand")}</th><th className="num">{t("Reserved")}</th><th className="num">{t("Free after reservations")}</th><th className="num">{t("Batches")}</th><th>{t("Next expiry")}</th>{sees && <><th className="num">{t("Avg cost / unit")}</th><th className="num">{t("Value (EGP)")}</th></>}</tr>}
          empty={t("No stock yet. Receive a shipment or add the stock you already have.")}
          footer={
            rows.length > 0 &&
            unitTotals.map(([unit, u], i) => (
              <tr key={unit}>
                <td>{t("Total")}{unitTotals.length > 1 && <span className="ms-1 font-normal text-slate-500">({t(unit)})</span>}</td>
                <td className="num">{qty(u.onHand)} {t(unit)}</td>
                <td className="num">{u.reserved.gt(0) ? qty(u.reserved) : "—"}</td>
                <td className={`num ${u.free.lt(0) ? "text-red-700" : ""}`}>{qty(u.free)}</td>
                <td colSpan={sees ? 3 : 2}></td>
                {sees && <td className="num">{i === 0 ? money(total) : ""}</td>}
              </tr>
            ))
          }
        >
          {rows.map((r) => (
            <tr key={r.itemId} className="hover:bg-slate-50">
              <td><RowLink href={`/products/${r.itemId}`}>{r.name}</RowLink> <span className="text-xs text-slate-500">{r.code}</span></td>
              <td className="num">{lowIds.has(r.itemId) && <span className="me-2"><Badge color="amber">{t("Low")}</Badge></span>}{qty(r.qty)} {t(r.unit)}</td>
              {(() => {
                const a = held.get(r.itemId) ?? NOTHING;
                return (
                  <>
                    <td className={`num ${a.reserved.gt(0) ? "text-amber-700" : "text-slate-400"}`}>{a.reserved.gt(0) ? qty(a.reserved) : "—"}</td>
                    <td className={`num ${a.free.lt(0) ? "font-medium text-red-700" : ""}`}>{qty(a.free)}</td>
                  </>
                );
              })()}
              <td className="num">{r.lots}</td>
              <td className={r.nextExpiry && r.nextExpiry <= soon ? "font-medium text-amber-700" : ""}>{t.date(r.nextExpiry)}</td>
              {sees && <td className="num">{money(r.value.div(r.qty))}</td>}
              {sees && <td className="num">{money(r.value)}</td>}
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
