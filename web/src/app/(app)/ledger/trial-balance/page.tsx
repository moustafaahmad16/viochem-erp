import type Decimal from "decimal.js";
import { Card, PageHeader, Table } from "@/components/ui";
import Link from "next/link";
import { getT } from "@/i18n/server";
import { toInputDate } from "@/lib/dates";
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
 *
 * By default every pair shows balances: an account's debits and credits are netted, and the
 * difference shows on whichever side is larger, so an account is never both a debit and a credit.
 * With view=totals the period columns show everything debited and credited instead.
 */
export default async function TrialBalancePage({ searchParams }: PageProps<"/ledger/trial-balance">) {
  const sp = await searchParams;
  // Older links pass asOf: the year to that day.
  const to = dateParam(sp.to ?? sp.asOf, today());
  const from = dateParam(sp.from, new Date(Date.UTC(to.getUTCFullYear(), 0, 1)));
  const [gl, t] = await Promise.all([generalLedger(), getT()]);
  const tb = trialBalance(gl, to, from);
  const totalsView = sp.view === "totals";
  const period = (r: { moves: { debit: Decimal; credit: Decimal }; change: { debit: Decimal; credit: Decimal } }) => (totalsView ? r.moves : r.change);
  const balanced = tb.debit.eq(tb.credit) && tb.opening.debit.eq(tb.opening.credit) && period(tb).debit.eq(period(tb).credit);
  const viewHref = (v?: string) => `/ledger/trial-balance?from=${toInputDate(from)}&to=${toInputDate(to)}${v ? `&view=${v}` : ""}`;
  const tab = (active: boolean) => `rounded-md px-3 py-1.5 ${active ? "bg-white font-medium text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"}`;

  return (
    <>
      <PageHeader title={t("Trial balance")} subtitle={t("{from} to {to} · EGP", { from: t.date(from), to: t.date(to) })} back={{ href: "/ledger", label: t("Chart of accounts") }} />
      <Card className="mb-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <DateFilter from={from} to={to} />
          <nav className="flex rounded-lg bg-slate-100 p-1 text-sm" aria-label={t("Show")}>
            <Link href={viewHref()} className={tab(!totalsView)} aria-current={!totalsView ? "page" : undefined}>{t("Balances")}</Link>
            <Link href={viewHref("totals")} className={tab(totalsView)} aria-current={totalsView ? "page" : undefined}>{t("Totals")}</Link>
          </nav>
        </div>
      </Card>
      <Warnings items={gl.warnings} />
      <p className="mb-3 text-sm text-slate-600">
        {t("Brought forward is the balance at the start of the period; at the end is what the next period brings forward. Income and expense accounts start each year from zero, after the year-end closing.")}{" "}
        {totalsView ? t("In the period shows everything debited and credited to each account.") : t("Each account shows once on each line: its debits and credits are netted, and the difference is on the larger side.")}
      </p>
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
              <Cell v={period(tb).debit} strong />
              <Cell v={period(tb).credit} strong />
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
              <Cell v={period(r).debit} />
              <Cell v={period(r).credit} />
              <Cell v={r.debit} />
              <Cell v={r.credit} />
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
