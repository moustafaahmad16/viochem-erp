import Decimal from "decimal.js";
import { ActionForm, Field, Submit } from "@/components/forms";
import { Card, PageHeader, Table } from "@/components/ui";
import { getT } from "@/i18n/server";
import { currentUser } from "@/lib/auth";
import { toInputDate, today } from "@/lib/dates";
import { db } from "@/lib/db";
import { CODES, generalLedger } from "@/lib/services/gl";
import { addRevaluation, removeRevaluation } from "../actions";
import { Amount } from "../parts";

export async function generateMetadata() {
  return { title: (await getT())("Exchange rates at period end") };
}

/**
 * Dollars in the bank and dollars owed to suppliers are carried at the rates they came in at. At the
 * end of a period they are valued at that day's rate, and the difference is an exchange gain or loss.
 */
export default async function RevaluationPage() {
  const [rows, gl, user, t] = await Promise.all([db.fxRevaluation.findMany({ orderBy: [{ date: "desc" }, { currency: "asc" }] }), generalLedger(), currentUser(), getT()]);
  const entries = new Map(gl.entries.filter((e) => e.ref === "Revaluation").map((e) => [`${e.date.getTime()}:${e.memo.slice(0, 3)}`, e]));
  const lastYearEnd = new Date(Date.UTC(today().getUTCFullYear() - 1, 11, 31));

  return (
    <>
      <PageHeader title={t("Exchange rates at period end")} subtitle={t("Foreign money held and owed, valued at the rate on the last day of the period")} back={{ href: "/ledger", label: t("Chart of accounts") }} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card padded={false} className="lg:col-span-2">
          <Table
            head={<tr><th>{t("Date")}</th><th>{t("Currency")}</th><th className="num">{t("Rate")}</th><th className="num">{t("Gain (loss)")}</th><th /></tr>}
            empty={t("No period-end rates yet.")}
          >
            {rows.map((r) => {
              const e = entries.get(`${r.date.getTime()}:${r.currency}`);
              // A gain is a credit to exchange differences.
              const change = e ? e.lines.filter((l) => l.code === CODES.fx).reduce((s, l) => s.plus(l.credit).minus(l.debit), new Decimal(0)) : null;
              return (
                <tr key={r.id}>
                  <td>{t.date(r.date)}</td>
                  <td>{r.currency}</td>
                  <td className="num">{r.rate.toString()}</td>
                  {change ? <Amount v={change} /> : <td className="num text-slate-400">{t("Nothing held")}</td>}
                  <td className="text-end">
                    {user?.role === "ADMIN" && (
                      <ActionForm action={removeRevaluation.bind(null, r.id)} className="">
                        <button className="text-xs text-slate-400 hover:text-red-600">{t("Remove")}</button>
                      </ActionForm>
                    )}
                  </td>
                </tr>
              );
            })}
          </Table>
        </Card>
        <div className="space-y-6">
          {user?.role === "ADMIN" && (
            <Card title={t("Value at a period-end rate")}>
              <ActionForm action={addRevaluation} resetOnSuccess>
                <Field label={t("Date")} name="date" type="date" defaultValue={toInputDate(lastYearEnd)} required hint={t("Usually the last day of the year, or of a quarter")} />
                <div className="grid grid-cols-2 gap-3">
                  <Field label={t("Currency")} name="currency" defaultValue="USD" required maxLength={3} />
                  <Field label={t("Rate (EGP)")} name="rate" inputMode="decimal" required hint={t("EGP for 1 unit that day, from the Central Bank")} />
                </div>
                <Submit>{t("Save")}</Submit>
              </ActionForm>
            </Card>
          )}
          <Card title={t("How it works")}>
            <p className="text-sm text-slate-600">{t("Every bank account and cash box in this currency, and everything owed to suppliers in it, is valued at the rate. The difference goes to 6350 Exchange differences on that day. Payments after it are measured against the new value.")}</p>
          </Card>
        </div>
      </div>
    </>
  );
}
