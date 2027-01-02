import Link from "next/link";
import { ActionForm, Submit } from "@/components/forms";
import { ButtonLink, Card, PageHeader } from "@/components/ui";
import type { T } from "@/i18n/core";
import { getT } from "@/i18n/server";
import { requireAdmin } from "@/lib/auth";
import { today } from "@/lib/dates";
import { money } from "@/lib/format";
import { settlementReview, type SettlementRow } from "@/lib/services/settlement";
import { settleAccounts } from "../../actions";
import { AccountLink } from "../../parts";

export async function generateMetadata() {
  return { title: (await getT())("Account settlement") };
}

const input =
  "block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 shadow-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20";

/** A balance with its side: 1,200.00 Dr or 1,200.00 Cr. VAT reads as owed or in credit. */
function Balance({ t, row }: { t: T; row: SettlementRow }) {
  const v = row.balance;
  if (v.isZero()) return <span className="text-slate-400">–</span>;
  const side = row.key === "vat" ? (v.lt(0) ? t("owed to the tax authority") : t("credit for us")) : v.lt(0) ? t("Cr") : t("Dr");
  return <>{money(v.abs())} <span className="text-xs text-slate-500">{side}</span></>;
}

function Row({ t, row }: { t: T; row: SettlementRow }) {
  const natural = row.balance.isZero() ? (row.debitNormal ? "D" : "C") : row.balance.lt(0) ? "C" : "D";
  return (
    <tr className="border-t border-slate-100">
      <td className="px-5 py-2">
        <input type="hidden" name="key" value={row.key} />
        {row.codes.map((c, i) => (
          <span key={c}>{i > 0 && " / "}<AccountLink code={c}><span className="font-mono text-xs text-slate-500">{c}</span></AccountLink></span>
        ))}{" "}
        <span className="text-slate-900">{t(row.name)}</span>
      </td>
      <td className="num px-3 py-2 whitespace-nowrap"><Balance t={t} row={row} /></td>
      <td className="px-3 py-2"><input name={`amount_${row.key}`} inputMode="decimal" aria-label={t("Actual balance")} placeholder={t("Leave as is")} className={`${input} num w-36`} /></td>
      <td className="px-5 py-2">
        <select name={`side_${row.key}`} defaultValue={natural} aria-label={t("Side")} className={`${input} ${row.key === "vat" ? "min-w-72" : "min-w-32"}`}>
          <option value="D">{row.key === "vat" ? t("Credit for us (debit)") : t("Debit")}</option>
          <option value="C">{row.key === "vat" ? t("Owed to the tax authority (credit)") : t("Credit")}</option>
        </select>
      </td>
    </tr>
  );
}

function Rows({ t, rows, title }: { t: T; rows: SettlementRow[]; title: string }) {
  return (
    <>
      <tr><th colSpan={4} className="bg-slate-50 px-5 py-2 text-start text-xs font-semibold uppercase tracking-wide text-slate-600">{title}</th></tr>
      {rows.map((r) => <Row key={r.key} t={t} row={r} />)}
    </>
  );
}

/**
 * The one-time account settlement: type the real balance each account closed the year on, and one
 * entry dated 31 December brings the books to it. Meant for the first year on the system, whose
 * earlier months were never entered.
 */
export default async function SettlePage({ searchParams }: PageProps<"/ledger/year-end/settle">) {
  await requireAdmin();
  const asked = Number((await searchParams).year);
  const year = Number.isInteger(asked) && asked > 2000 ? asked : today().getUTCFullYear() - 1;
  const [r, t] = await Promise.all([settlementReview(year), getT()]);
  const date = t.date(r.date);
  const tax = r.rows.filter((x) => x.tax);
  const other = r.rows.filter((x) => !x.tax);

  return (
    <>
      <PageHeader
        title={t("Account settlement {year}", { year })}
        subtitle={t("Once only: bring each account to the balance it really closed the year on, for the months before the system.")}
        back={{ href: `/ledger/year-end?year=${year}`, label: t("Closing the year") }}
      />

      {r.done.length ? (
        <Card>
          <p className="text-sm text-slate-700">{t("The accounts were settled for {year} in {number}. Their balances on {date} carry into {next}.", { year, number: r.done[0].number, date, next: year + 1 })}</p>
          <p className="mt-1 text-sm text-slate-600">{t("To settle them again, delete that entry first.")}</p>
          <div className="mt-3"><ButtonLink href={`/ledger/journal/${r.done[0].id}`}>{t("Open {number}", { number: r.done[0].number })}</ButtonLink></div>
        </Card>
      ) : r.locked ? (
        <Card><p className="text-sm text-slate-700">{t("{year} is locked, so nothing dated {date} can be added. Unlock it from the chart of accounts to settle its accounts.", { year, date })}</p></Card>
      ) : (
        <Card padded={false}>
          <div className="space-y-1 px-5 pt-4 text-sm text-slate-600">
            <p>{t("Type the real balance of each account on {date}, the one in the accountant's books, and whether it is debit or credit. Leave a row empty to keep it as it is.", { date })}</p>
            <p>{t("One entry dated {date} books the difference on each account against 3900 Opening balances. It doesn't change {year}'s profit, and {next} starts from these balances.", { date, year, next: year + 1 })}</p>
            <p>{t("It shows in December's VAT return as a separate adjustment, not as December's VAT.")}</p>
          </div>
          <ActionForm action={settleAccounts.bind(null, year)} className="mt-3">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-slate-500">
                  <th className="px-5 py-2 text-start font-medium">{t("Account")}</th>
                  <th className="num px-3 py-2 font-medium">{t("In the system on {date}", { date })}</th>
                  <th className="px-3 py-2 text-start font-medium">{t("Actual balance")}</th>
                  <th className="px-5 py-2 text-start font-medium">{t("Side")}</th>
                </tr>
              </thead>
              <tbody>
                <Rows t={t} rows={tax} title={t("Taxes")} />
                <Rows t={t} rows={other} title={t("Other accounts")} />
              </tbody>
            </table>
            <div className="space-y-2 px-5 pb-5 pt-2">
              <p className="text-xs text-slate-500">{t("Customers, suppliers, stock, cheques and bank accounts aren't listed: they take their opening balances on their own pages, so they stay in step with their documents.")}</p>
              <Submit confirm="Book the settlement entry? It can be done once; delete the entry to redo it.">{t("Book the settlement")}</Submit>
            </div>
          </ActionForm>
        </Card>
      )}
      <p className="mt-4 text-sm"><Link href={`/ledger/trial-balance?from=${year}-12-31&to=${year}-12-31`} className="text-brand-700 hover:underline">{t("Trial balance")}</Link></p>
    </>
  );
}
