import { Card, PageHeader, RowLink, Table } from "@/components/ui";
import { canSeeMoney } from "@/lib/auth";
import { today } from "@/lib/dates";
import { money, qty } from "@/lib/format";
import { stockMovements, type StockMovementRow } from "@/lib/services/reports";
import { getT } from "@/i18n/server";
import { DateFilter, dateParam } from "../../ledger/parts";

export async function generateMetadata() {
  return { title: (await getT())("Stock movement") };
}

type Bucket = Exclude<keyof StockMovementRow, "itemId" | "code" | "name" | "unit">;
const BUCKETS: { key: Bucket; label: string }[] = [
  { key: "opening", label: "At the start" },
  { key: "received", label: "Came in" },
  { key: "sold", label: "Went out on invoices" },
  { key: "returned", label: "Came back" },
  { key: "adjusted", label: "Count corrections" },
  { key: "closing", label: "At the end" },
];

/** Stock movement for a period (حركة المخزون): opening, in, out and closing per product, in quantity and cost. */
export default async function StockMovementPage({ searchParams }: PageProps<"/reports/stock-movement">) {
  const t = await getT();
  const sp = await searchParams;
  const now = today();
  const from = dateParam(sp.from, new Date(Date.UTC(now.getUTCFullYear(), 0, 1)));
  const to = dateParam(sp.to, now);
  const [{ rows, total }, sees] = await Promise.all([stockMovements(from, to), canSeeMoney()]);

  return (
    <>
      <PageHeader title={t("Stock movement")} subtitle={sees ? t("What was in stock at the start, what came in and went out, and what was left at the end, at cost in EGP") : t("What was in stock at the start, what came in and went out, and what was left at the end")} />
      <Card className="mb-4">
        <DateFilter from={from} to={to} />
      </Card>
      <Card padded={false}>
        <Table
          head={
            <tr>
              <th>{t("Product")}</th>
              {BUCKETS.map((b) => <th key={b.key} className="num">{t(b.label)}</th>)}
            </tr>
          }
          empty={t("No stock moved in these dates.")}
          footer={sees && rows.length > 0 && <tr><td>{t("Total")}</td>{BUCKETS.map((b) => <td key={b.key} className="num">{money(total[b.key].value)}</td>)}</tr>}
        >
          {rows.map((r) => (
            <tr key={r.itemId}>
              <td>
                <RowLink href={`/products/${r.itemId}`}>{r.name}</RowLink>
                <div className="text-xs text-slate-500">{r.code} · {r.unit}</div>
              </td>
              {/* The value at cost, with the quantity under it: one column per movement, so the table fits the page. */}
              {BUCKETS.map((b) => (
                <td key={b.key} className={`num ${b.key === "closing" ? "font-medium" : ""}`}>
                  {sees && !r[b.key].value.isZero() && money(r[b.key].value)}
                  {!r[b.key].qty.isZero() && <div className={sees ? "text-xs font-normal text-slate-500" : ""}>{qty(r[b.key].qty)} {t(r.unit)}</div>}
                </td>
              ))}
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
