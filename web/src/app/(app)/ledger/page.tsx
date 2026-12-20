import Link from "next/link";
import { ActionForm, Field, Select, Submit } from "@/components/forms";
import { Badge, ButtonLink, Card, PageHeader, Table } from "@/components/ui";
import { getT } from "@/i18n/server";
import { currentUser } from "@/lib/auth";
import { toInputDate, today } from "@/lib/dates";
import Decimal from "decimal.js";
import { generalLedger, normal, SECTIONS, totals, type GlAccount } from "@/lib/services/gl";
import type { LedgerSection } from "@prisma/client";
import { closedThrough } from "@/lib/services/lock";
import { addLedgerAccount, closeBooks } from "./actions";
import { AccountLink, Amount, Warnings } from "./parts";
import { userCan } from "@/lib/permissions";

export async function generateMetadata() {
  return { title: (await getT())("Chart of accounts") };
}

export default async function ChartPage() {
  const [gl, user, t, closed] = await Promise.all([generalLedger(), currentUser(), getT(), closedThrough()]);
  const now = today();
  const sums = totals(gl, { to: now });
  const sections = Object.keys(SECTIONS) as LedgerSection[];
  // A parent shows its own balance plus all its sub-accounts'.
  const parents = new Map<string, number>();
  for (const a of gl.accounts) if (a.parentCode) parents.set(a.parentCode, (parents.get(a.parentCode) ?? 0) + 1);
  const balanceOf = (a: GlAccount) =>
    gl.accounts.filter((c) => c.code === a.code || c.parentCode === a.code).reduce((s, c) => s.plus(normal(c.section, sums.get(c.code))), new Decimal(0));
  const parentOptions = gl.accounts.filter((a) => a.ledgerAccountId && !a.system && !a.parentCode).map((a) => ({ value: a.ledgerAccountId!, label: `${a.code} ${t(a.name)}`, group: t(SECTIONS[a.section].label) }));

  return (
    <>
      <PageHeader
        title={t("Chart of accounts")}
        subtitle={t("Balances on {date}, in EGP. Invoices, shipments, payments and expenses post here by themselves.", { date: t.date(now) })}
        actions={
          <>
            <ButtonLink href="/ledger/trial-balance" variant="secondary">{t("Trial balance")}</ButtonLink>
            <ButtonLink href="/ledger/balance-sheet" variant="secondary">{t("Balance sheet")}</ButtonLink>
            <ButtonLink href="/ledger/journal">{t("Journal")}</ButtonLink>
          </>
        }
      />
      <Warnings items={gl.warnings} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {sections.map((s) => {
            const accounts = gl.accounts.filter((a) => a.section === s);
            if (!accounts.length) return null;
            return (
              <Card key={s} title={t(SECTIONS[s].label)} padded={false}>
                <Table head={<tr><th className="w-20">{t("Code")}</th><th>{t("Account")}</th><th className="num">{t("Balance")}</th></tr>}>
                  {accounts.map((a) => (
                    <tr key={a.code} className={`${a.active ? "" : "text-slate-400"} ${parents.has(a.code) ? "font-medium" : ""}`}>
                      <td className="font-mono text-xs text-slate-500">{a.code}</td>
                      <td className={a.parentCode ? "ps-8" : undefined}>
                        <AccountLink code={a.code}>{t(a.name)}</AccountLink>
                        {parents.has(a.code) && <span className="ms-2 text-xs font-normal text-slate-500">{t("{n} sub-accounts", { n: parents.get(a.code)! })}</span>}
                        {a.system && <span className="ms-2"><Badge color="blue">{t("Automatic")}</Badge></span>}
                        {a.currency && a.currency !== "EGP" && <span className="ms-2"><Badge>{a.currency}</Badge></span>}
                        {!a.active && <span className="ms-2"><Badge>{t("Not in use")}</Badge></span>}
                      </td>
                      <Amount v={balanceOf(a)} />
                    </tr>
                  ))}
                </Table>
              </Card>
            );
          })}
        </div>
        <div className="space-y-6">
          <Card title={t("Closing the books")}>
            <p className="mb-3 text-sm text-slate-600">
              {closed ? t("Closed up to {date}. Nothing dated on or before it can be added, changed, cancelled or removed.", { date: t.date(closed) }) : t("Open. Close a month once its VAT return is filed, and a year once its accounts are final.")}
            </p>
            <p className="mb-3 text-sm"><Link href="/ledger/year-end" className="font-medium text-brand-700 hover:underline">{t("Closing the year: checklist and closing entry")}</Link></p>
            {userCan(user, "edit:ledger") && (
              <ActionForm action={closeBooks}>
                <Field label={t("Closed up to")} name="closedThrough" type="date" defaultValue={toInputDate(closed)} hint={t("Leave empty to open the books again. A mistake found later is corrected with a credit note or a journal entry dated after this day.")} />
                <Submit variant="secondary">{t("Save")}</Submit>
              </ActionForm>
            )}
          </Card>
          {userCan(user, "edit:ledger") && (
            <Card title={t("Add an account")}>
              <ActionForm action={addLedgerAccount} resetOnSuccess>
                <div className="grid grid-cols-3 gap-3">
                  <Field label={t("Code")} name="code" inputMode="numeric" maxLength={4} placeholder={t("4 digits, e.g. {value}", { value: "6230" })} />
                  <Field label={t("Name")} name="name" required className="col-span-2" />
                </div>
                <Select label={t("Under")} name="parentId" placeholder={t("Nothing: a main account")} options={parentOptions} hint={t("Pick an account to add a sub-account under it, like an investor under 2420 Investors. Its code and section come from that account.")} />
                <Select label={t("Section")} name="section" placeholder={t("Choose")} options={sections.map((s) => ({ value: s, label: t(SECTIONS[s].label) }))} hint={t("For a main account.")} />
                <p className="text-xs text-slate-500">{t("An account under selling, administrative or finance costs also shows up as an expense category.")}</p>
                <Submit>{t("Add account")}</Submit>
              </ActionForm>
            </Card>
          )}
          <Card title={t("How the codes work")}>
            <ul className="space-y-1 text-sm text-slate-600">
              <li><b>1</b> {t("Assets: 1110 cash boxes and 1120 banks, one line each")}</li>
              <li><b>2</b> {t("Liabilities")}</li>
              <li><b>3</b> {t("Equity")}</li>
              <li><b>4</b> {t("Income")}</li>
              <li><b>5</b> {t("Cost of sales")}</li>
              <li><b>6</b> {t("Expenses: 61 selling, 62 administrative, 63 finance")}</li>
              <li><b>7</b> {t("Income tax")}</li>
            </ul>
            <p className="mt-3 text-xs text-slate-500">{t("Accounts marked Automatic are kept from documents and can't take manual entries.")}</p>
          </Card>
        </div>
      </div>
    </>
  );
}
