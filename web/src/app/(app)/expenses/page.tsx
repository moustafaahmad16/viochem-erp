import Decimal from "decimal.js";
import { DateInput } from "@/components/date-input";
import { ActionForm, Field, Select, Submit } from "@/components/forms";
import { Card, PageHeader, Table } from "@/components/ui";
import { getT } from "@/i18n/server";
import { Pager } from "@/components/list-tools";
import { PAGE_SIZE, pageParam, slicePage } from "@/lib/paging";
import { sortByParam, sortParam } from "@/lib/sorting";
import { SortTh } from "@/components/sort-heading";
import { currentUser } from "@/lib/auth";
import { parseInputDate, toInputDate, today } from "@/lib/dates";
import { db } from "@/lib/db";
import { money } from "@/lib/format";
import { expenseAccounts } from "@/lib/services/profit";
import { accountOptions, AccountSelect } from "../payments/parts";
import { addExpense, deleteExpense } from "./actions";
import { userCan } from "@/lib/permissions";

export async function generateMetadata() {
  return { title: (await getT())("Expenses") };
}

function safeDate(v: unknown, fallback: Date) {
  try {
    return parseInputDate(typeof v === "string" ? v : "") ?? fallback;
  } catch {
    return fallback;
  }
}

export default async function ExpensesPage({ searchParams }: PageProps<"/expenses">) {
  const sp = await searchParams;
  const now = today();
  const from = safeDate(sp.from, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
  const to = safeDate(sp.to, now);
  const [expenses, accounts, user, categories, t] = await Promise.all([
    db.expense.findMany({ where: { date: { gte: from, lte: to } }, include: { account: true, ledgerAccount: true }, orderBy: [{ date: "desc" }, { id: "desc" }] }),
    accountOptions({ egpOnly: true }),
    currentUser(),
    expenseAccounts(),
    getT(),
  ]);
  const groupOf = new Map(categories.map((c) => [c.category.toLowerCase(), c.group]));
  const byCategory = new Map<string, Decimal>();
  // An expense is shown under its account's name today, even if the account was renamed since.
  const categoryOf = (e: (typeof expenses)[number]) => e.ledgerAccount?.name ?? e.category;
  for (const e of expenses) byCategory.set(categoryOf(e), (byCategory.get(categoryOf(e)) ?? new Decimal(0)).plus(e.amount.toString()));
  const total = [...byCategory.values()].reduce((s, v) => s.plus(v), new Decimal(0));
  const vat = expenses.reduce((s, e) => s.plus(e.vat.toString()), new Decimal(0));

  return (
    <>
      <PageHeader title={t("Expenses")} subtitle={t("Running costs: rent, salaries, transport. Freight and customs go on the shipment, so they become part of the product cost.")} />
      <Card className="mb-4">
        <form className="flex flex-wrap items-end gap-3 text-sm">
          <label>
            <span className="mb-1 block text-slate-600">{t("From")}</span>
            <DateInput name="from" defaultValue={toInputDate(from)} compact />
          </label>
          <label>
            <span className="mb-1 block text-slate-600">{t("To")}</span>
            <DateInput name="to" defaultValue={toInputDate(to)} compact />
          </label>
          <button className="rounded-lg bg-brand-600 px-4 py-2 font-medium text-white hover:bg-brand-700">{t("Show")}</button>
          <span className="ms-auto text-slate-600">{t.date(from)} {t("to")} {t.date(to)}: <strong className="text-slate-900">{t.egp(money(total))}</strong> {t("before VAT")}</span>
        </form>
      </Card>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title={t("By category")} padded={false}>
            <Table head={<tr><th>{t("Category")}</th><th className="num">{t("Amount (EGP)")}</th><th className="num">{t("Share")}</th></tr>} empty={t("No expenses in these dates.")} footer={total.gt(0) && <tr><td>{t("Total")}</td><td className="num">{money(total)}</td><td /></tr>}>
              {[...byCategory].sort((a, b) => b[1].cmp(a[1])).map(([cat, v]) => (
                <tr key={cat}><td>{t(cat)}<div className="text-xs text-slate-500">{t(groupOf.get(cat.toLowerCase()) ?? "General and administrative")}{groupOf.has(cat.toLowerCase()) ? "" : ` · ${t("Other")}`}</div></td><td className="num">{money(v)}</td><td className="num">{v.div(total).times(100).toFixed(0)}%</td></tr>
              ))}
            </Table>
          </Card>
          <Card title={t("Each expense")} padded={false}>
            <Table head={<tr><SortTh by="date" newest>{t("Date")}</SortTh><SortTh by="expense">{t("Expense")}</SortTh><SortTh by="paidFrom">{t("Paid from")}</SortTh><SortTh by="amount" num>{t("Amount")}</SortTh><SortTh by="vat" num>{t("VAT")}</SortTh><th /></tr>} empty={t("No expenses in these dates.")} footer={vat.gt(0) && <tr><td colSpan={4}>{t("VAT you can reclaim")}</td><td className="num">{money(vat)}</td><td /></tr>}>
              {slicePage(sortByParam(expenses, sortParam(sp, ["date", "expense", "paidFrom", "amount", "vat"] as const), { date: (e) => e.date, expense: (e) => t(categoryOf(e)), paidFrom: (e) => e.account?.name, amount: (e) => e.amount, vat: (e) => (e.vat.isZero() ? null : e.vat) }), pageParam(sp)).map((e) => (
                <tr key={e.id}>
                  <td>{t.date(e.date)}</td>
                  <td>
                    {t(categoryOf(e))}{e.payee && <span className="text-slate-500"> · {e.payee}</span>}
                    <div className="text-xs text-slate-500">{[e.number, e.description, e.reference].filter(Boolean).join(" · ")}</div>
                  </td>
                  <td>{e.account?.name}</td>
                  <td className="num">{money(e.amount)}</td>
                  <td className="num">{e.vat.toString() === "0" ? "" : money(e.vat)}</td>
                  <td className="text-end">
                    {userCan(user, "manage-money") && (
                      <ActionForm action={deleteExpense.bind(null, e.id)} className="">
                        <button className="text-xs text-slate-400 hover:text-red-600">{t("Delete")}</button>
                      </ActionForm>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
            <Pager total={expenses.length} page={pageParam(sp)} size={PAGE_SIZE} />
          </Card>
        </div>
        <div id="add" className="scroll-mt-6">
        <Card title={t("Add an expense")}>
          <ActionForm action={addExpense} resetOnSuccess>
            <Select label={t("Category")} name="category" required placeholder={t("Choose")} options={categories.map((c) => ({ value: c.category, label: t(c.category), group: t(c.group), keywords: `${c.category} ${c.group}` }))} hint={t("Your accountant can add more in the chart of accounts")} />
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("Amount before VAT (EGP)")} name="amount" inputMode="decimal" required />
              <Field label={t("VAT (EGP)")} name="vat" inputMode="decimal" hint={t("If the bill shows VAT")} />
            </div>
            <Field label={t("Tax kept back (EGP)")} name="wht" inputMode="decimal" hint={t("Withholding tax you deduct from the payee and pay to the tax authority. What you pay is the amount plus VAT less this.")} />
            <Field label={t("Date")} name="date" type="date" defaultValue={toInputDate(now)} required />
            <AccountSelect label="Paid from" accounts={accounts} />
            <p className="text-xs text-slate-500">{t("Equipment, furniture or a vehicle that lasts for years is not an expense: add it under Fixed assets so its cost is spread over its life. Repairs and upkeep are expenses.")}</p>
            <Field label={t("Paid to")} name="payee" />
            <Field label={t("Details")} name="description" />
            <Field label={t("Reference")} name="reference" hint={t("Bill or receipt number")} />
            <Submit>{t("Save expense")}</Submit>
          </ActionForm>
        </Card>
        </div>
      </div>
    </>
  );
}
