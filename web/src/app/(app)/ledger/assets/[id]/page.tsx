import Decimal from "decimal.js";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, Field, Submit } from "@/components/forms";
import { Card, PageHeader, Stat, Table } from "@/components/ui";
import { getT } from "@/i18n/server";
import { currentUser } from "@/lib/auth";
import { toInputDate, today } from "@/lib/dates";
import { db } from "@/lib/db";
import { money } from "@/lib/format";
import { bookValue, depreciationSchedule } from "@/lib/services/assets";
import { accountOptions, AccountSelect } from "../../../payments/parts";
import { removeAsset, sellAsset } from "../../actions";
import { userCan } from "@/lib/permissions";

export async function generateMetadata({ params }: PageProps<"/ledger/assets/[id]">) {
  const a = await db.fixedAsset.findUnique({ where: { id: Number((await params).id) } });
  return { title: a?.name ?? "" };
}

export default async function AssetPage({ params }: PageProps<"/ledger/assets/[id]">) {
  const a = await db.fixedAsset.findUnique({ where: { id: Number((await params).id) }, include: { account: true, disposalAccount: true, journalLine: { include: { entry: true } } } });
  if (!a) notFound();
  const [user, t, accounts] = await Promise.all([currentUser(), getT(), accountOptions({ egpOnly: true })]);
  const now = today();
  const upTo = a.disposedOn && a.disposedOn < now ? a.disposedOn : now;
  const v = bookValue(a, upTo);
  // The whole plan, months still to come included.
  const plan = depreciationSchedule(a, new Date(Date.UTC(9999, 0, 1)));
  const after = plan.map((_, i) => plan.slice(0, i + 1).reduce((v, r) => v.minus(r.amount), new Decimal(a.cost.toString())));
  const admin = userCan(user, "edit:assets");

  return (
    <>
      <PageHeader
        title={a.name}
        subtitle={[a.number, a.category, t("bought {date}", { date: t.date(a.acquiredOn) }), a.account && t("from {account}", { account: a.account.name }), a.journalLine && t("booked in {ref}", { ref: a.journalLine.entry.number })].filter(Boolean).join(" · ")}
        back={{ href: "/ledger/assets", label: t("Fixed assets") }}
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        <Stat label={t("Cost")} value={t.egp(money(v.cost))} />
        <Stat label={t("Depreciation to date")} value={t.egp(money(v.depreciated))} />
        <Stat label={t("Book value")} value={a.disposedOn ? t("Sold or scrapped {date}", { date: t.date(a.disposedOn) }) : t.egp(money(v.value))} />
        <Stat label={t("Each month")} value={plan.length ? t.egp(money(plan[0].amount)) : "–"} hint={t("{n} months, to EGP {salvage} left", { n: a.lifeMonths, salvage: money(a.salvage) })} />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title={t("Depreciation, month by month")} padded={false} className="lg:col-span-2">
          <Table head={<tr><th>{t("Month end")}</th><th className="num">{t("Depreciation")}</th><th className="num">{t("Book value after")}</th><th /></tr>} empty={t("Nothing to depreciate.")}>
            {plan.map((r, i) => (
              <tr key={i} className={r.date > upTo ? "text-slate-400" : ""}>
                <td>{t.date(r.date)}</td>
                <td className="num">{money(r.amount)}</td>
                <td className="num">{money(after[i])}</td>
                <td className="text-xs">{r.date > upTo ? t("To come") : t("Booked")}</td>
              </tr>
            ))}
          </Table>
        </Card>
        <div className="space-y-6">
          {a.journalLine && (
            <Card title={t("Purchase")}>
              <p className="text-sm text-slate-600">
                {t("Booked in journal entry {ref} on {date}, so it isn't paid or booked again here.", { ref: a.journalLine.entry.number, date: t.date(a.journalLine.entry.date) })}{" "}
                <Link href={`/ledger/journal/${a.journalLine.entryId}`} className="font-medium text-brand-700 hover:underline">{t("Open the entry")}</Link>
              </p>
            </Card>
          )}
          {admin && !a.disposedOn && (
            <Card title={t("Sold or scrapped")}>
              <ActionForm action={sellAsset.bind(null, a.id)}>
                <Field label={t("Date")} name="date" type="date" defaultValue={toInputDate(now)} required />
                <Field label={t("Amount received (EGP)")} name="proceeds" inputMode="decimal" hint={t("0 or empty if it was scrapped")} />
                <AccountSelect label="Into account" accounts={accounts} />
                <p className="text-xs text-slate-500">{t("The difference between what it brought in and its book value is booked as a gain or loss on selling assets.")}</p>
                <Submit variant="secondary">{t("Save")}</Submit>
              </ActionForm>
            </Card>
          )}
          {a.disposedOn && (
            <Card title={t("Sold or scrapped")}>
              <p className="text-sm text-slate-600">{t("On {date} for EGP {amount}", { date: t.date(a.disposedOn), amount: money(a.disposalProceeds) })}{a.disposalAccount && ` · ${a.disposalAccount.name}`}</p>
            </Card>
          )}
          {admin && (
            <Card title={t("Entered by mistake?")}>
              <ActionForm action={removeAsset.bind(null, a.id)}>
                <p className="text-sm text-slate-600">{t("Removing it takes its purchase, depreciation and sale out of the books.")}</p>
                <Submit variant="danger">{t("Remove asset")}</Submit>
              </ActionForm>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
