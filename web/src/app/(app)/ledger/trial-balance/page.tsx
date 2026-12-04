import type Decimal from "decimal.js";
import { Card, PageHeader, Table } from "@/components/ui";
import { getT } from "@/i18n/server";
import { today } from "@/lib/dates";
import { money } from "@/lib/format";
import { generalLedger, SECTIONS, trialBalance } from "@/lib/services/gl";
import { AccountLink, DateFilter, dateParam, Warnings } from "../parts";

export async function generateMetadata() {
  return { title: (await getT())("Trial balance") };
}

const Cell = ({ v, strong = false }: { v: Decimal; strong?: boolean }) => <td className={`num ${strong ? "font-semibold" : ""}`}>{v.isZero() ? "" : money(v)}</td>;

/**
 * The trial balance with balances and totals: what each account brought forward at the start of the
 * period, its debits and credits in the period, and its balance at the end, which is what the next
 * period brings forward. Each pair of columns balances on its own.
 */
export default async function TrialBalancePage({ searchParams }: PageProps<"/ledger/trial-balance">) {
  const sp = await searchParams;
  // Older links pass asOf: the year to that day.
  const to = dateParam(sp.to ?? sp.asOf, today());
  const from = dateParam(sp.from, new Date(Date.UTC(to.getUTCFullYear(), 0, 1)));
  const [gl, t] = await Promise.all([generalLedger(), getT()]);
  const tb = trialBalance(gl, to, from);
  const balanced = tb.debit.eq(tb.credit) && tb.opening.debit.eq(tb.opening.credit) && tb.moves.debit.eq(tb.moves.credit);

  return (
    <>
      <PageHeader title={t("Trial balance")} subtitle={t("{from} to {to} · EGP", { from: t.date(from), to: t.date(to) })} back={{ href: "/ledger", label: t("Chart of accounts") }} />
      <Card className="mb-4"><DateFilter from={from} to={to} /></Card>
      <Warnings items={gl.warnings} />
      <p className="mb-3 text-sm text-slate-600">{t("Brought forward is the balance at the start of the period; at the end is what the next period brings forward. Income and expense accounts start each year from zero, after the year-end closing.")}</p>
      <Card padded={false}>
        <Table
          head={
            <>
              <tr>
                <th rowSpan={2} className="w-20">{t("Code")}</th>
                <th rowSpan={2}>{t("Account")}</th>
                <th colSpan={2} className="text-center">{t("Brought forward")}</th>
                <th colSpan={2} className="text-center">{t("In the period")}</th>
                <th colSpan={2} className="text-center">{t("At the end")}</th>
              </tr>
              <tr>
                {[0, 1, 2].flatMap((i) => [<th key={`d${i}`} className="num">{t("Debit")}</th>, <th key={`c${i}`} className="num">{t("Credit")}</th>])}
              </tr>
            </>
          }
          empty={t("Nothing posted yet.")}
          footer={
            <tr>
              <td colSpan={2}>{t("Total")} {balanced ? <span className="ms-2 text-emerald-700">{t("Balanced")}</span> : <span className="ms-2 text-red-700">{t("Not balanced")}</span>}</td>
              <Cell v={tb.opening.debit} strong />
              <Cell v={tb.opening.credit} strong />
              <Cell v={tb.moves.debit} strong />
              <Cell v={tb.moves.credit} strong />
              <Cell v={tb.debit} strong />
              <Cell v={tb.credit} strong />
            </tr>
          }
        >
          {tb.rows.map((r) => (
            <tr key={r.account.code}>
              <td className="whitespace-nowrap font-mono text-xs text-slate-500">{r.account.code}</td>
              <td>
                <AccountLink code={r.account.code}>{t(r.account.name)}</AccountLink>
                <div className="text-xs text-slate-500">{t(SECTIONS[r.account.section].label)}</div>
              </td>
              <Cell v={r.opening.debit} />
              <Cell v={r.opening.credit} />
              <Cell v={r.moves.debit} />
              <Cell v={r.moves.credit} />
              <Cell v={r.debit} />
              <Cell v={r.credit} />
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
