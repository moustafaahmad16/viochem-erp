import Link from "next/link";
import type Decimal from "decimal.js";
import { CheckCircle2, Circle, CircleAlert, Lock } from "lucide-react";
import { ActionForm, Submit } from "@/components/forms";
import { Badge, ButtonLink, Card, PageHeader, Stat } from "@/components/ui";
import type { T } from "@/i18n/core";
import { getT } from "@/i18n/server";
import { currentUser } from "@/lib/auth";
import { toInputDate, today } from "@/lib/dates";
import { money } from "@/lib/format";
import { userCan } from "@/lib/permissions";
import { yearEndReview, type YearEndCheck } from "@/lib/services/year-end";
import { closeYear } from "../actions";
import { AccountLink, Amount, codedName } from "../parts";
import { YearEndGuide } from "./guide";

export async function generateMetadata() {
  return { title: (await getT())("Closing the year") };
}

const CHECKS: Record<YearEndCheck["key"], { title: string; why: string }> = {
  draftInvoices: { title: "Invoices still in draft", why: "A draft isn't a sale yet. Post it, or delete it if it won't go out." },
  draftCredits: { title: "Credit notes still in draft", why: "Post them so the year's sales are right." },
  openDeliveries: { title: "Goods delivered but not invoiced", why: "The goods left in this year: invoice them, dated in this year if the sale was." },
  arrivedNotReceived: { title: "Shipments arrived but not received into stock", why: "Receive them so the stock count matches." },
  chequesIn: { title: "Customers' cheques due but not cleared", why: "Mark each as cleared or bounced, so the bank balance is right." },
  chequesOut: { title: "Your cheques due but not cashed", why: "Mark each as cashed once it shows on the bank statement." },
  estimatedCharges: { title: "Shipment costs still estimated", why: "Fine at year end. Replace an estimate with the real bill if it has come." },
  ledgerWarnings: { title: "Gaps in the books, any year", why: "The books can't post these until they are fixed." },
};

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children: React.ReactNode }) {
  return (
    <div className={`flex gap-3 rounded-xl border p-4 ${done ? "border-emerald-200 bg-emerald-50/60" : "border-slate-200 bg-white"}`}>
      <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${done ? "bg-emerald-600 text-white" : "bg-slate-100 text-slate-600"}`}>{done ? "✓" : n}</div>
      <div className="min-w-0">
        <div className="font-medium text-slate-900">{title}</div>
        <div className="mt-0.5 text-sm text-slate-600">{children}</div>
      </div>
    </div>
  );
}

function Mark({ state }: { state: "ok" | "fix" | "look" | "wait" }) {
  if (state === "ok") return <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-hidden />;
  if (state === "fix") return <CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-600" aria-hidden />;
  if (state === "look") return <CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" aria-hidden />;
  return <Circle className="mt-0.5 h-5 w-5 shrink-0 text-slate-300" aria-hidden />;
}

function CheckRow({ t, c }: { t: T; c: YearEndCheck }) {
  const def = CHECKS[c.key];
  const state = c.count === 0 ? "ok" : c.level;
  return (
    <li className="flex gap-3 py-3">
      <Mark state={state} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-slate-900">{t(def.title)}</span>
          {c.count > 0 ? <Badge color={c.level === "fix" ? "red" : "amber"}>{c.count}</Badge> : <span className="text-sm text-emerald-700">{t("None")}</span>}
        </div>
        {c.count > 0 && (
          <>
            <p className="mt-0.5 text-sm text-slate-600">{t(def.why)}</p>
            {c.docs.length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-2">
                {c.docs.map((d) => (
                  <li key={d.href + d.label}>
                    <Link href={d.href} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs hover:border-brand-300 hover:bg-brand-50">
                      <span className="font-mono font-medium text-brand-700">{d.label}</span>
                      <span className="text-slate-500">{t.date(d.date)}</span>
                      {d.detail && <span className="max-w-40 truncate text-slate-600">{t(d.detail)}</span>}
                    </Link>
                  </li>
                ))}
                {c.count > c.docs.length && <li className="self-center text-xs text-slate-500">{t("and {n} more", { n: c.count - c.docs.length })}</li>}
              </ul>
            )}
            {c.messages && (
              <ul className="mt-2 list-disc ps-5 text-sm text-slate-700">
                {c.messages.map((m) => <li key={m}>{t.message(m)}</li>)}
              </ul>
            )}
          </>
        )}
      </div>
    </li>
  );
}

function ManualRow({ title, children, href, link }: { title: string; children?: React.ReactNode; href: string; link: string }) {
  return (
    <li className="flex gap-3 py-3">
      <Mark state="wait" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium text-slate-900">{title}</span>
          <Link href={href} className="text-sm font-medium text-brand-700 hover:underline">{link}</Link>
        </div>
        {children}
      </div>
    </li>
  );
}

const Proof = ({ ok, children }: { ok: boolean | null; children: React.ReactNode }) => (
  <li className="flex gap-3 py-2 text-sm">
    <Mark state={ok === null ? "wait" : ok ? "ok" : "fix"} />
    <span className={ok === null ? "text-slate-500" : "text-slate-800"}>{children}</span>
  </li>
);

const egp = (v: Decimal) => (v.lt(0) ? `(${money(v.neg())})` : money(v));

export default async function YearEndPage({ searchParams }: PageProps<"/ledger/year-end">) {
  const sp = await searchParams;
  const now = today();
  const asked = Number(sp.year);
  const [r, t, user] = await Promise.all([yearEndReview(Number.isInteger(asked) ? asked : null, now), getT(), currentUser()]);
  const year = r.year;
  const names = r.names;
  const next = year + 1;
  const endText = t.date(r.end);
  const jan1 = t.date(new Date(Date.UTC(next, 0, 1)));
  const retainedLine = r.closing.lines.find((l) => l.code === "3200");
  const toRetained = retainedLine ? retainedLine.credit.minus(retainedLine.debit) : null;
  const closedDone = r.ended && r.closing.booked;
  const allDone = closedDone && r.locked;
  const canEdit = userCan(user, "edit:ledger");

  return (
    <>
      <PageHeader
        title={t("Closing the year {year}", { year })}
        subtitle={t("Finish the year's work, check the figures, then lock the year. The closing entry itself is booked by the system.")}
        back={{ href: "/ledger", label: t("Chart of accounts") }}
        actions={<YearEndGuide />}
      />

      <nav className="mb-4 flex flex-wrap gap-1 text-sm" aria-label={t("Year")}>
        {r.years.map((y) => (
          <Link key={y} href={`/ledger/year-end?year=${y}`} className={`rounded-full px-3 py-1 ${y === year ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-200"}`}>{y}</Link>
        ))}
      </nav>

      {allDone ? (
        <div className="mb-4 flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-900">
          <Lock className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
          <div>
            <div className="font-semibold">{t("{year} is closed.", { year })}</div>
            <div className="text-sm">{t("Its profit is in retained earnings, {next} started from zero, and nothing dated in {year} can change.", { year, next })}</div>
          </div>
        </div>
      ) : (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {!r.ended
            ? t("{year} ends on {date}. Clear the list below before then; lock the year once the accountant has approved the figures.", { year, date: endText })
            : !r.closing.booked
              ? t("{year} had no income or expenses in the system, so there is nothing to close.", { year })
              : t("{year} has ended and its closing entry is booked, but the year isn't locked yet: changes dated in {year} would still change it.", { year })}
        </div>
      )}

      <div className="mb-6 grid gap-3 md:grid-cols-3">
        <Step n={1} done={r.toFix === 0} title={t("Finish the year's work")}>
          {r.toFix === 0 ? t("Nothing left open in {year}.", { year }) : t("Things left to finish: {n}.", { n: r.toFix })}
        </Step>
        <Step n={2} done={closedDone} title={t("Closing entry · automatic")}>
          {closedDone ? t("Booked on {date}.", { date: endText }) : r.ended ? t("Nothing to close: no income or expenses.") : t("Booked by the system on {date}, dated {end}.", { date: jan1, end: endText })}
        </Step>
        <Step n={3} done={r.locked} title={t("Lock the year · you")}>
          {r.locked ? t("Locked up to {date}.", { date: t.date(r.closed!) }) : t("After the accountant approves the figures.")}
        </Step>
      </div>

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label={t("Income in {year}", { year })} value={egp(r.figures.revenue)} />
        <Stat label={t("Costs and expenses")} value={egp(r.figures.costs)} />
        <Stat label={r.figures.netProfit.lt(0) ? t("Loss for the year") : t("Profit for the year")} value={egp(r.figures.netProfit)} tone={r.figures.netProfit.lt(0) ? "warn" : "good"} hint={r.ended ? undefined : t("So far, up to today")} />
        <Stat label={t("Trial balance")} value={r.figures.balanced ? t("Balanced") : t("Not balanced")} tone={r.figures.balanced ? "good" : "warn"} hint={t("Debits equal credits, and the balance sheet adds up")} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title={t("Checked by the system")} actions={<span className="text-xs text-slate-500">{t("Updates by itself as you fix each one")}</span>}>
            <ul className="divide-y divide-slate-100">
              {r.checks.map((c) => <CheckRow key={c.key} t={t} c={c} />)}
            </ul>
          </Card>

          <Card title={t("Only you can check these")}>
            <ul className="divide-y divide-slate-100">
              <ManualRow title={t("Match each bank and cash box with its statement on {date}", { date: endText })} href="/accounts" link={t("Bank & cash")}>
                {r.money.length > 0 && (
                  <table className="mt-2 w-full text-sm">
                    <tbody>
                      {r.money.map((m) => (
                        <tr key={m.code} className="border-t border-slate-100">
                          <td className="py-1"><Link href={`/accounts/${m.id}`} className="hover:text-brand-700 hover:underline">{t(m.name)}</Link>{m.currency !== "EGP" && <span className="ms-2"><Badge>{m.currency}</Badge></span>}</td>
                          <Amount v={m.balance} />
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </ManualRow>
              <ManualRow title={t("Count the stock, and adjust any batch that differs")} href="/stock" link={t("Stock on hand")} />
              <ManualRow title={t("Book the year-end entries the system can't know")} href={`/ledger/journal?from=${year}-12-01&to=${year}-12-31`} link={t("Journal")}>
                <p className="mt-0.5 text-sm text-slate-600">{t("Costs of {year} not billed yet (rent, electricity), income tax, and anything else the accountant asks for, dated {date}.", { year, date: endText })}</p>
              </ManualRow>
              <ManualRow title={t("First year on the system? Settle the balances from before it")} href={`/ledger/year-end/settle?year=${year}`} link={t("Account settlement")}>
                <p className="mt-0.5 text-sm text-slate-600">{t("Type the real closing balance of VAT, withholding tax and any other account, once, and the system brings them to it on {date}.", { date: endText })}</p>
              </ManualRow>
              <ManualRow title={t("File December's VAT return")} href={`/reports/vat?month=${year}-12`} link={t("Monthly VAT")} />
            </ul>
          </Card>
          <Card
            title={t("Closing entry")}
            actions={r.closing.booked ? <Link href={`/ledger/journal?from=${toInputDate(r.end)}&to=${next}-01-01`} className="text-sm font-medium text-brand-700 hover:underline">{t("In the journal")}</Link> : <Badge color="amber">{t("Preview")}</Badge>}
            padded={false}
          >
            <p className="px-5 pt-4 text-sm text-slate-600">
              {r.closing.booked ? t("Income and expenses of {year} closed to retained earnings, on {date}.", { year, date: endText }) : t("What the system will book on {date} if the figures stay as they are today.", { date: jan1 })}
            </p>
            {r.closing.lines.length ? (
              <table className="mt-2 w-full text-sm">
                <thead>
                  <tr className="text-xs text-slate-500"><th className="px-5 py-2 text-start font-medium">{t("Account")}</th><th className="num px-2 py-2 font-medium">{t("Debit")}</th><th className="num px-5 py-2 font-medium">{t("Credit")}</th></tr>
                </thead>
                <tbody>
                  {r.closing.lines.map((l) => (
                    <tr key={l.code} className={`border-t border-slate-100 ${l.code === "3200" ? "bg-brand-50/60 font-semibold" : ""}`}>
                      <td className="px-5 py-1.5"><AccountLink code={l.code}>{codedName(t, `${l.code} ${names.get(l.code) ?? ""}`)}</AccountLink></td>
                      <Amount v={l.debit} className="px-2" />
                      <Amount v={l.credit} className="px-5" />
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="px-5 py-4 text-sm text-slate-500">{t("No income or expenses in {year} yet.", { year })}</p>
            )}
            <div className="h-3" />
          </Card>
        </div>

        <div className="space-y-6">
          <Card title={t("Lock the year")}>
            {r.locked ? (
              <p className="text-sm text-slate-700">{t("Locked up to {date}. To change something in {year}, unlock it from the chart of accounts.", { date: t.date(r.closed!), year })}</p>
            ) : !r.ended ? (
              <p className="text-sm text-slate-600">{t("You can lock {year} from {date}.", { year, date: jan1 })}</p>
            ) : canEdit ? (
              <ActionForm action={closeYear.bind(null, year)}>
                <p className="text-sm text-slate-600">{t("After this, nothing dated on or before {date} can be added, changed, cancelled or removed. A mistake found later is corrected in {next}.", { date: endText, next })}</p>
                {r.toFix > 0 && <p className="text-sm font-medium text-red-700">{t("Still open in {year}: {n}.", { n: r.toFix, year })}</p>}
                <Submit confirm="Lock the year? Nothing dated in it can change after this.">{t("Lock {year}", { year })}</Submit>
              </ActionForm>
            ) : (
              <p className="text-sm text-slate-600">{t("Someone who can edit the chart of accounts locks the year.")}</p>
            )}
          </Card>

          <Card title={t("How you'll know it worked")}>
            <ul>
              <Proof ok={closedDone || null}>{t("The journal shows \"Year-end closing\" on {date}", { date: endText })}</Proof>
              <Proof ok={closedDone && toRetained ? toRetained.eq(r.figures.netProfit) : null}>{t("Its 3200 line equals the year's profit: {amount}", { amount: egp(r.figures.netProfit) })}</Proof>
              <Proof ok={r.after ? r.after.incomeLeft === 0 : null}>{t("Income and expenses start {next} at zero", { next })}</Proof>
              <Proof ok={r.after ? r.after.earlierProfit.isZero() : null}>{t("The {next} balance sheet has no profit from earlier years left unclosed", { next })}</Proof>
              <Proof ok={r.figures.balanced}>{t("The trial balance on {date} balances", { date: endText })}</Proof>
              <Proof ok={r.locked || null}>{t("The books are locked up to {date}", { date: endText })}</Proof>
            </ul>
            <div className="mt-3 flex flex-wrap gap-2">
              <ButtonLink href={`/ledger/trial-balance?from=${next}-01-01&to=${next}-01-31`} variant="secondary">{t("Trial balance")}</ButtonLink>
              <ButtonLink href={`/ledger/balance-sheet?asOf=${next}-01-01`} variant="secondary">{t("Balance sheet")}</ButtonLink>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
