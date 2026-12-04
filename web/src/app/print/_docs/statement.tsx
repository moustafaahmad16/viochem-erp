import { customerAddress, money } from "@/lib/format";
import { AGE_BUCKETS } from "@/lib/ledger";
import { customerAccounts, statementFor, type Period } from "@/lib/services/accounts";
import { formatDate, today } from "@/lib/dates";
import type { PrintDoc } from "./registry";
import { Sheet } from "./sheet";

type Account = Awaited<ReturnType<typeof customerAccounts>>[number];

/** Bilingual customer statement of account (كشف حساب), as of today, or for a period. */
export async function statementDocs(ids: number[], period: Period = {}): Promise<PrintDoc[]> {
  const accounts = (await Promise.all(ids.map((id) => customerAccounts({ id })))).flat();
  return accounts.map((acc) => ({ id: acc.customer.id, name: `Statement ${acc.customer.name}`, node: <StatementSheet acc={acc} period={period} /> }));
}

function StatementSheet({ acc, period }: { acc: Account; period: Period }) {
  const c = acc.customer;
  const cut = statementFor(acc.statement, period, (l) => ({ in: l.charge, out: l.payment }));
  return (
    <Sheet>
      <header className="flex items-start justify-between border-b-2 border-brand-600 pb-5 shadow-[0_2px_0_0_var(--color-accent-500)]">
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="Viochem for Trading and Industry" className="h-16 w-auto" />
        </div>
        <div className="text-right">
          <div className="text-xl font-semibold">Statement of account</div>
          <div className="text-xl font-semibold" dir="rtl">كشف حساب</div>
        </div>
      </header>

      <section className="mt-6 grid grid-cols-2 gap-8">
        <div>
          <div className="text-xs uppercase text-slate-500">Customer · العميل</div>
          <div className="mt-1 text-base font-semibold">{c.name}</div>
          {customerAddress(c) && <div className="whitespace-pre-line text-slate-600">{customerAddress(c)}</div>}
          {c.taxId && <div className="text-slate-600">Tax no. · رقم التسجيل الضريبي: {c.taxId}</div>}
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 self-start text-right">
          <dt className="text-slate-500">Date · التاريخ</dt>
          <dd>{formatDate(today())}</dd>
          {(period.from || period.to) && (
            <>
              <dt className="text-slate-500">Period · الفترة</dt>
              <dd>{[period.from && formatDate(period.from), period.to && formatDate(period.to)].filter(Boolean).join(" – ")}</dd>
            </>
          )}
          <dt className="text-slate-500">{period.to ? "Balance at end · الرصيد في نهاية الفترة" : "Balance due · الرصيد المستحق"}</dt>
          <dd className="font-semibold">EGP {money(period.to ? cut.closing : acc.balance)}</dd>
        </dl>
      </section>

      <table className="mt-8 w-full">
        <thead>
          <tr className="border-b border-slate-300 text-left text-xs text-slate-500 [&>th]:pb-2">
            <th>Date · التاريخ</th>
            <th>Document · المستند</th>
            <th className="text-right">Debit · مدين</th>
            <th className="text-right">Credit · دائن</th>
            <th className="text-right">Balance · الرصيد</th>
          </tr>
        </thead>
        <tbody>
          {period.from && (
            <tr className="border-b border-slate-100 [&>td]:py-2">
              <td>{formatDate(period.from)}</td>
              <td>Brought forward · رصيد أول المدة</td>
              <td />
              <td />
              <td className="text-right font-medium tabular-nums">{money(cut.opening)}</td>
            </tr>
          )}
          {cut.rows.map((l, i) => (
            <tr key={i} className="border-b border-slate-100 [&>td]:py-2">
              <td>{formatDate(l.date)}</td>
              <td>
                {l.label}
                {l.detail && <div className="text-xs text-slate-500">{l.detail}</div>}
              </td>
              <td className="text-right tabular-nums">{l.charge.isZero() ? "" : money(l.charge)}</td>
              <td className="text-right tabular-nums">{l.payment.isZero() ? "" : money(l.payment)}</td>
              <td className="text-right font-medium tabular-nums">{money(l.balance)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <table className="mt-8 w-full text-center">
        <thead>
          <tr className="text-xs text-slate-500">{AGE_BUCKETS.map((b) => <th key={b} className="pb-1 font-normal">{b}</th>)}</tr>
        </thead>
        <tbody>
          <tr className="border-t border-slate-300 [&>td]:pt-2">{acc.aging.map((v, i) => <td key={i} className="tabular-nums">{money(v)}</td>)}</tr>
        </tbody>
      </table>

      <p className="mt-10 text-xs text-slate-500">Amounts in Egyptian pounds · المبالغ بالجنيه المصري</p>
    </Sheet>
  );
}
