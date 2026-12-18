import Link from "next/link";
import { ButtonLink, Card, PageHeader } from "@/components/ui";
import { currentUser } from "@/lib/auth";
import { getT } from "@/i18n/server";
import { Pager } from "@/components/list-tools";
import { PAGE_SIZE, pageParam, slicePage } from "@/lib/paging";
import { today } from "@/lib/dates";
import { money } from "@/lib/format";
import { generalLedger } from "@/lib/services/gl";
import { AccountLink, DateFilter, dateParam, memoText } from "../parts";
import { userCan } from "@/lib/permissions";

export async function generateMetadata() {
  return { title: (await getT())("Journal") };
}

export default async function JournalPage({ searchParams }: PageProps<"/ledger/journal">) {
  const sp = await searchParams;
  const now = today();
  const from = dateParam(sp.from, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
  const to = dateParam(sp.to, now);
  const manualOnly = sp.manual === "1";
  const [gl, user, t] = await Promise.all([generalLedger(), currentUser(), getT()]);
  const names = new Map(gl.accounts.map((a) => [a.code, a.name]));
  const entries = gl.entries.filter((e) => e.date >= from && e.date <= to && (!manualOnly || e.manualId)).reverse();
  const qs = (manual: boolean) => `?from=${sp.from ?? ""}&to=${sp.to ?? ""}${manual ? "&manual=1" : ""}`;

  return (
    <>
      <PageHeader
        title={t("Journal")}
        subtitle={t("Every entry in the books. Documents post their own entries; manual entries cover the rest.")}
        back={{ href: "/ledger", label: t("Chart of accounts") }}
        actions={userCan(user, "edit:journal") ? <ButtonLink href="/ledger/journal/new">{t("New journal entry")}</ButtonLink> : undefined}
      />
      <Card className="mb-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <DateFilter from={from} to={to} />
          <div className="flex gap-1 rounded-lg bg-slate-100 p-1 text-sm">
            <Link href={qs(false)} className={`rounded-md px-3 py-1 ${manualOnly ? "text-slate-600" : "bg-white font-medium shadow-sm"}`}>{t("All")}</Link>
            <Link href={qs(true)} className={`rounded-md px-3 py-1 ${manualOnly ? "bg-white font-medium shadow-sm" : "text-slate-600"}`}>{t("Manual only")}</Link>
          </div>
        </div>
      </Card>
      <div className="space-y-3">
        {!entries.length && <Card><p className="text-sm text-slate-500">{t("No entries in these dates.")}</p></Card>}
        {slicePage(entries, pageParam(sp)).map((e, i) => (
          <Card key={`${e.ref}-${i}`} padded={false}>
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 px-5 py-2.5 text-sm">
              <div>
                <span className="text-slate-500">{t.date(e.date)}</span>
                <span className="mx-2">·</span>
                {e.href ? <Link href={e.href} className="font-medium text-brand-700 hover:underline">{t(e.ref)}</Link> : <span className="font-medium">{t(e.ref)}</span>}
                <span className="ms-2 text-slate-600">{memoText(t, e.memo, { transfer: e.ref === "Transfer" })}</span>
              </div>
              {e.manualId && <span className="text-xs font-medium text-accent-700">{t("Manual")}</span>}
              {e.kind === "closing" && <span className="text-xs font-medium text-brand-700">{t("Year-end closing")}</span>}
              {e.kind === "carry" && <span className="text-xs font-medium text-slate-500">{t("For the record: balances carry forward by themselves")}</span>}
            </div>
            <table className="w-full text-sm">
              <tbody>
                {e.lines.map((l, j) => (
                  <tr key={j} className="border-b border-slate-50 last:border-0">
                    <td className={`py-1.5 ${l.credit.isZero() ? "ps-5" : "ps-12"}`}>
                      <span className="me-2 inline-block font-mono text-xs text-slate-400">{l.code}</span>
                      <AccountLink code={l.code}>{t(names.get(l.code) ?? l.code)}</AccountLink>
                      {l.memo && <span className="ms-2 text-xs text-slate-500">{memoText(t, l.memo)}</span>}
                    </td>
                    <td className="num w-36 py-1.5">{l.debit.isZero() ? "" : money(l.debit)}</td>
                    <td className="num w-36 py-1.5 pe-5">{l.credit.isZero() ? "" : money(l.credit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        ))}
        {entries.length > PAGE_SIZE && <Card padded={false}><Pager total={entries.length} page={pageParam(sp)} size={PAGE_SIZE} /></Card>}
      </div>
    </>
  );
}
