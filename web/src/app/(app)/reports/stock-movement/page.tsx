import { Card, PageHeader, RowLink, Table } from "@/components/ui";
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
  const { rows, total } = await stockMovements(from, to);

  return (
    <>
      <PageHeader title={t("Stock movement")} subtitle={t("What was in stock at the start, what came in and went out, and what was left at the end, at cost in EGP")} />
      <Card className="mb-4">
        <DateFilter from={from} to={to} />
      </Card>
      <Card padded={false}>
        <Table
          head={
            <>
              <tr>
                <th rowSpan={2}>{t("Product")}</th>
                {BUCKETS.map((b) => <th key={b.key} colSpan={2} className="text-center">{t(b.label)}</th>)}
              </tr>
              <tr>{BUCKETS.map((b) => [<th key={`${b.key}q`} className="num">{t("Qty")}</th>, <th key={`${b.key}v`} className="num">{t("Value")}</th>])}</tr>
            </>
          }
          empty={t("No stock moved in these dates.")}
          footer={rows.length > 0 && <tr><td>{t("Total")}</td>{BUCKETS.map((b) => [<td key={`${b.key}q`} />, <td key={`${b.key}v`} className="num">{money(total[b.key].value)}</td>])}</tr>}
        >
          {rows.map((r) => (
            <tr key={r.itemId}>
              <td>
                <RowLink href={`/products/${r.itemId}`}>{r.name}</RowLink>
                <div className="text-xs text-slate-500">{r.code} · {r.unit}</div>
              </td>
              {BUCKETS.map((b) => [
                <td key={`${b.key}q`} className="num">{r[b.key].qty.isZero() ? "" : qty(r[b.key].qty)}</td>,
                <td key={`${b.key}v`} className={`num ${b.key === "closing" ? "font-medium" : ""}`}>{r[b.key].value.isZero() ? "" : money(r[b.key].value)}</td>,
              ])}
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
