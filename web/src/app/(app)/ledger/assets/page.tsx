import Decimal from "decimal.js";
import { ButtonLink, Card, PageHeader, RowLink, Table } from "@/components/ui";
import { getT } from "@/i18n/server";
import { currentUser } from "@/lib/auth";
import { today } from "@/lib/dates";
import { db } from "@/lib/db";
import { money } from "@/lib/format";
import { bookValue } from "@/lib/services/assets";
import { userCan } from "@/lib/permissions";

export async function generateMetadata() {
  return { title: (await getT())("Fixed assets") };
}

export default async function AssetsPage() {
  const [assets, user, t] = await Promise.all([db.fixedAsset.findMany({ orderBy: [{ acquiredOn: "desc" }, { id: "desc" }] }), currentUser(), getT()]);
  const now = today();
  const rows = assets.map((a) => ({ a, ...bookValue(a, a.disposedOn && a.disposedOn < now ? a.disposedOn : now) }));
  const held = rows.filter((r) => !r.a.disposedOn);
  const sum = (f: (r: (typeof rows)[number]) => Decimal) => held.reduce((s, r) => s.plus(f(r)), new Decimal(0));

  return (
    <>
      <PageHeader
        title={t("Fixed assets")}
        subtitle={t("Equipment, vehicles and furniture. Their cost is spread over their life as monthly depreciation.")}
        actions={userCan(user, "edit:assets") ? <ButtonLink href="/ledger/assets/new">{t("Add an asset")}</ButtonLink> : undefined}
      />
      <Card padded={false}>
        <Table
          head={<tr><th>{t("Asset")}</th><th>{t("Bought")}</th><th className="num">{t("Cost")}</th><th className="num">{t("Depreciation to date")}</th><th className="num">{t("Book value")}</th></tr>}
          empty={t("No fixed assets yet. Add each one when it is bought.")}
          footer={held.length > 0 ? <tr><td colSpan={2}>{t("Total held")}</td><td className="num">{money(sum((r) => r.cost))}</td><td className="num">{money(sum((r) => r.depreciated))}</td><td className="num">{money(sum((r) => r.value))}</td></tr> : undefined}
        >
          {rows.map(({ a, cost, depreciated, value }) => (
            <tr key={a.id} className={a.disposedOn ? "text-slate-400" : ""}>
              <td>
                <RowLink href={`/ledger/assets/${a.id}`}>{a.name}</RowLink>
                <div className="text-xs text-slate-500">{[a.number, a.category, a.disposedOn && t("Sold or scrapped {date}", { date: t.date(a.disposedOn) })].filter(Boolean).join(" · ")}</div>
              </td>
              <td>{t.date(a.acquiredOn)}</td>
              <td className="num">{money(cost)}</td>
              <td className="num">{money(depreciated)}</td>
              <td className="num">{a.disposedOn ? "" : money(value)}</td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
