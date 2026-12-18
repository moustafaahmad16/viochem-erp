import Decimal from "decimal.js";
import { notFound } from "next/navigation";
import { ActionForm, Field, Select, Submit, TextArea } from "@/components/forms";
import { Card, PageHeader, RowLink, Stat, Table } from "@/components/ui";
import { getT } from "@/i18n/server";
import { currentUser } from "@/lib/auth";
import { toInputDate, today } from "@/lib/dates";
import { db } from "@/lib/db";
import { money } from "@/lib/format";
import { accountLedgers } from "@/lib/services/banking";
import { transfer, updateAccount } from "../actions";
import { DateFilter, memoText, optionalDate } from "../../ledger/parts";
import { statementFor } from "@/lib/services/accounts";
import { AccountFields } from "../fields";
import { userCan } from "@/lib/permissions";

export default async function AccountPage({ params, searchParams }: PageProps<"/accounts/[id]">) {
  const id = Number((await params).id);
  const sp = await searchParams;
  const period = { from: optionalDate(sp.from), to: optionalDate(sp.to) };
  const [[l], user, others, t] = await Promise.all([
    accountLedgers({ id }),
    currentUser(),
    db.moneyAccount.findMany({ where: { active: true, id: { not: id } }, orderBy: { name: "asc" } }),
    getT(),
  ]);
  if (!l) notFound();
  const a = l.account;
  const now = today();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const thisMonth = l.ledger.filter((m) => m.date >= monthStart);
  const inflow = thisMonth.filter((m) => m.amount.gt(0) && m.label !== "Opening balance").reduce((s, m) => s + m.amount.toNumber(), 0);
  const outflow = thisMonth.filter((m) => m.amount.lt(0)).reduce((s, m) => s - m.amount.toNumber(), 0);
  // The bank statement for a period: the balance brought forward, the movements, the balance at the end.
  const cut = statementFor(l.ledger, period, (m) => ({ in: Decimal.max(m.amount, 0), out: Decimal.max(m.amount.neg(), 0) }));
  const filtered = !!(period.from || period.to);

  return (
    <>
      <PageHeader title={a.name} subtitle={`${t(a.kind === "BANK" ? "Bank account" : "Cash")} · ${a.currency}`} back={{ href: "/accounts", label: t("Bank & cash") }} />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label={t("Balance")} value={`${a.currency} ${money(l.balance)}`} tone={l.balance.lt(0) ? "warn" : "default"} />
        <Stat label={t("In this month")} value={`${a.currency} ${money(inflow)}`} />
        <Stat label={t("Out this month")} value={`${a.currency} ${money(outflow)}`} />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title={t("Movements")} padded={false} className="lg:col-span-2">
          <div className="border-b border-slate-100 px-4 py-3">
            <DateFilter from={period.from} to={period.to} />
          </div>
          <Table
            head={<tr><th>{t("Date")}</th><th>{t("What")}</th><th className="num">{t("In")}</th><th className="num">{t("Out")}</th><th className="num">{t("Balance")}</th></tr>}
            empty={t("Nothing has gone in or out yet.")}
            footer={
              filtered && (
                <>
                  <tr>
                    <td colSpan={2}>{period.to ? t("Balance at {date}", { date: t.date(period.to) }) : t("Balance now")}</td>
                    <td className="num">{money(cut.in)}</td>
                    <td className="num">{money(cut.out)}</td>
                    <td className="num">{money(cut.closing)}</td>
                  </tr>
                  {period.from && (
                    <tr>
                      <td colSpan={4}>{t("Brought forward to {date}", { date: t.date(period.from) })}</td>
                      <td className="num">{money(cut.opening)}</td>
                    </tr>
                  )}
                </>
              )
            }
          >
            {[...(filtered ? cut.rows : l.ledger)].reverse().map((m, i) => (
              <tr key={i}>
                <td>{t.date(m.date)}</td>
                <td>
                  {m.href ? <RowLink href={m.href}>{t(m.label)}</RowLink> : t(m.label)}
                  {m.detail && <div className="text-xs text-slate-500">{memoText(t, m.detail)}</div>}
                </td>
                <td className="num">{m.amount.gt(0) ? money(m.amount) : ""}</td>
                <td className="num">{m.amount.lt(0) ? money(m.amount.neg()) : ""}</td>
                <td className="num font-medium">{money(m.balance)}</td>
              </tr>
            ))}
          </Table>
        </Card>
        <div className="space-y-6">
          {a.active && others.length > 0 && (
            <Card title={t("Move money to another account")}>
              <ActionForm action={transfer.bind(null, a.id)} resetOnSuccess>
                <Select label={t("To")} name="toAccountId" options={others.map((o) => ({ value: o.id, label: `${o.name} (${o.currency})` }))} />
                <div className="grid grid-cols-2 gap-3">
                  <Field label={t("Amount ({currency})", { currency: a.currency })} name="amount" inputMode="decimal" required />
                  <Field label={t("Date")} name="date" type="date" defaultValue={toInputDate(today())} required />
                </div>
                <Field label={t("Amount received")} name="toAmount" inputMode="decimal" hint={t("Only when the other account is in a different currency")} />
                <TextArea label={t("Note")} name="note" />
                <Submit variant="secondary">{t("Save transfer")}</Submit>
              </ActionForm>
            </Card>
          )}
          {userCan(user, "manage-money") && (
            <Card title={t("Details")}>
              <ActionForm action={updateAccount.bind(null, a.id)}>
                <AccountFields a={a} />
              </ActionForm>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
