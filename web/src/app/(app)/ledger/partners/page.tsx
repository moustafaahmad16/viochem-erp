import Link from "next/link";
import Decimal from "decimal.js";
import { ActionForm, Field, Select, Submit, TextArea } from "@/components/forms";
import { Card, PageHeader, Table } from "@/components/ui";
import { getT } from "@/i18n/server";
import { currentUser } from "@/lib/auth";
import { toInputDate, today } from "@/lib/dates";
import { db } from "@/lib/db";
import { money } from "@/lib/format";
import { OWNER_KINDS, ownerAccounts, ownerEntries } from "@/lib/services/owners";
import { createInvestor, createPartner, recordPartnerMoney } from "./actions";
import { userCan } from "@/lib/permissions";

export async function generateMetadata() {
  return { title: (await getT())("Partners & investors") };
}

export default async function PartnersPage() {
  const [accounts, entries, cashAndBanks, user, t] = await Promise.all([
    ownerAccounts(),
    ownerEntries(),
    db.moneyAccount.findMany({ where: { active: true, currency: "EGP" }, orderBy: [{ kind: "asc" }, { name: "asc" }] }),
    currentUser(),
    getT(),
  ]);
  const admin = userCan(user, "edit:partners");
  const capital = accounts.filter((a) => a.group === "31");
  const current = accounts.filter((a) => a.group === "33");
  const investors = accounts.filter((a) => a.group === "2420");
  // The investors' total is on 2420 itself plus every investor under it.
  const sum = (list: typeof accounts) => list.reduce((s, a) => s.plus(a.balance), new Decimal(0));
  const accountName = (name: string) => t(name);

  const balances = (title: string, hint: string, list: typeof accounts) => (
    <Card title={title} padded={false}>
      <p className="px-5 pb-2 text-xs text-slate-500">{hint}</p>
      <Table
        head={<tr><th>{t("Account")}</th><th className="num">{t("Balance (EGP)")}</th></tr>}
        empty={t("No accounts yet.")}
        footer={list.length > 1 ? <tr><td>{t("Total")}</td><td className="num">{money(sum(list))}</td></tr> : undefined}
      >
        {list.map((a) => (
          <tr key={a.id}>
            <td><Link href={`/ledger/${a.code}`} className="text-brand-700 hover:underline">{a.code} {accountName(a.name)}</Link></td>
            <td className={`num ${a.balance.lt(0) ? "text-red-700" : ""}`}>{money(a.balance)}</td>
          </tr>
        ))}
      </Table>
    </Card>
  );

  return (
    <>
      <PageHeader
        title={t("Partners & investors")}
        subtitle={t("Capital, drawings, and money partners and investors put in or take out. Each one posts its journal entry by itself, so none of it goes to expenses.")}
        back={{ href: "/ledger", label: t("Chart of accounts") }}
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <div className="grid gap-6 md:grid-cols-2">
            {balances(t("Capital"), t("What partners paid in as capital."), capital)}
            {balances(t("Partners' current accounts"), t("Positive: the company owes the partner. Negative: the partner has drawn more than they put in."), current)}
          </div>
          {balances(t("Investors"), t("What the company owes each investor (a liability). Negative: the investor has been paid more than they put in."), investors)}
          <Card title={t("Latest entries")} padded={false} actions={<Link href="/ledger/journal?manual=1" className="text-sm text-brand-700 hover:underline">{t("Journal")}</Link>}>
            <Table head={<tr><th>{t("Entry")}</th><th>{t("Date")}</th><th>{t("What")}</th><th>{t("Bank or cash")}</th><th className="num">{t("Amount (EGP)")}</th></tr>} empty={t("Nothing recorded yet.")}>
              {entries.map((e) => {
                const cash = e.lines.find((l) => l.moneyAccount);
                const amount = cash ? new Decimal(cash.debit.toString()).minus(cash.credit.toString()) : null;
                return (
                  <tr key={e.id}>
                    <td><Link href={`/ledger/journal/${e.id}`} className="text-brand-700 hover:underline">{e.number}</Link></td>
                    <td>{t.date(e.date)}</td>
                    <td>{e.memo.split(" · ").map((part, i) => (i === 0 ? t(part) : part)).join(" · ")}</td>
                    <td>{cash?.moneyAccount?.name ?? ""}</td>
                    <td className={`num ${amount?.lt(0) ? "text-red-700" : "text-emerald-700"}`}>{amount ? `${amount.gt(0) ? "+" : ""}${money(amount)}` : ""}</td>
                  </tr>
                );
              })}
            </Table>
          </Card>
        </div>
        {admin && (
          <div className="space-y-6">
            <Card title={t("Record money in or out")}>
              <ActionForm action={recordPartnerMoney} resetOnSuccess>
                <Select
                  label={t("What happened")}
                  name="kind"
                  required
                  defaultValue="DRAWING"
                  options={Object.entries(OWNER_KINDS).map(([value, k]) => ({ value, label: t(k.label), detail: t(k.moneyIn ? "Money comes in" : "Money goes out") }))}
                />
                <Select
                  label={t("Partner")}
                  name="ledgerAccountId"
                  placeholder={t("Shared account (3100 / 3300 / 2420)")}
                  options={accounts.map((a) => ({ value: a.id, label: `${a.code} ${accountName(a.name)}`, group: a.group === "31" ? t("Capital (for capital paid in or taken back)") : a.group === "33" ? t("Current accounts (for drawings)") : t("Investors") }))}
                  hint={t("Leave empty to use the shared accounts.")}
                />
                <Select label={t("Bank or cash")} name="moneyAccountId" required options={cashAndBanks.map((m) => ({ value: m.id, label: m.name, group: t(m.kind === "CASH" ? "Cash" : "Banks") }))} placeholder={t("Choose…")} />
                <div className="grid grid-cols-2 gap-3">
                  <Field label={t("Amount (EGP)")} name="amount" inputMode="decimal" required />
                  <Field label={t("Date")} name="date" type="date" defaultValue={toInputDate(today())} required />
                </div>
                <TextArea label={t("Note")} name="note" rows={2} placeholder={t("e.g. {value}", { value: t("Cash for the family") })} />
                <Submit>{t("Save")}</Submit>
              </ActionForm>
            </Card>
            <Card title={t("Add a partner")}>
              <ActionForm action={createPartner} resetOnSuccess>
                <Field label={t("Name")} name="name" required hint={t("Gives the partner their own capital account and current account.")} />
                <Submit variant="secondary">{t("Add partner")}</Submit>
              </ActionForm>
            </Card>
            <Card title={t("Add an investor")}>
              <ActionForm action={createInvestor} resetOnSuccess>
                <Field label={t("Name")} name="name" required hint={t("Gives the investor their own account under 2420 Investors.")} />
                <Submit variant="secondary">{t("Add investor")}</Submit>
              </ActionForm>
            </Card>
          </div>
        )}
      </div>
    </>
  );
}
