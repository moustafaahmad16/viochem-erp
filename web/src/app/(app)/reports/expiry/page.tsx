import { ExportButtons } from "@/components/export-buttons";
import { canSeeMoney } from "@/lib/auth";
import { Badge, Card, PageHeader, RowLink, Table, NameLink } from "@/components/ui";
import { today } from "@/lib/dates";
import { getT } from "@/i18n/server";
import { money, qty } from "@/lib/format";
import { expiringLots } from "@/lib/services/reports";
import { batchName } from "@/lib/services/batches";

export async function generateMetadata() {
  return { title: (await getT())("Expiring batches") };
}

const WINDOWS = [30, 90, 180, 365];

export default async function ExpiryPage({ searchParams }: PageProps<"/reports/expiry">) {
  const t = await getT();
  const days = WINDOWS.includes(Number((await searchParams).days)) ? Number((await searchParams).days) : 90;
  const [lots, sees] = await Promise.all([expiringLots(days), canSeeMoney()]);
  const now = today();

  return (
    <>
      <PageHeader title={t("Expiring batches")} subtitle={t("Stock to sell first, or to re-test")} actions={<ExportButtons report="expiry" query={{ days: String(days) }} />} />
      <div className="mb-3 flex flex-wrap gap-1">
        {WINDOWS.map((w) => (
          <a key={w} href={`/reports/expiry?days=${w}`} className={`rounded-full px-3 py-1 text-sm ${days === w ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-200"}`}>
            {t("{n} days", { n: w })}
          </a>
        ))}
      </div>
      <Card padded={false}>
        <Table head={<tr><th>{t("Batch")}</th><th>{t("Product")}</th><th>{t("Expiry")}</th><th className="num">{t("Days left")}</th><th className="num">{t("On hand")}</th>{sees && <th className="num">{t("Value (EGP)")}</th>}</tr>} empty={t("No batches expire in the next {n} days.", { n: days })}>
          {lots.map((l) => {
            const left = Math.round((l.expiryDate!.getTime() - now.getTime()) / 86_400_000);
            return (
              <tr key={l.id}>
                <td><RowLink href={`/stock/batches/${l.id}`}>{batchName(l)}</RowLink></td>
                <td><NameLink href={`/products/${l.itemId}`}>{l.item.name}</NameLink></td>
                <td>{t.date(l.expiryDate)}</td>
                <td className="num">{left < 0 ? <Badge color="red">{t("Expired")}</Badge> : left <= 30 ? <Badge color="amber">{left}</Badge> : left}</td>
                <td className="num">{qty(l.qtyOnHand)} {t(l.item.unit)}</td>
                {sees && <td className="num">{money(Number(l.qtyOnHand) * Number(l.unitCostEgp))}</td>}
              </tr>
            );
          })}
        </Table>
      </Card>
    </>
  );
}
