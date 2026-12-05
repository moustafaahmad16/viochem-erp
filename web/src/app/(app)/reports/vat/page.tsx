import type Decimal from "decimal.js";
import { ExportButtons } from "@/components/export-buttons";
import { SearchSelect } from "@/components/search-select";
import { Card, PageHeader, RowLink, Stat, Table } from "@/components/ui";
import { getT } from "@/i18n/server";
import { monthsSince, today } from "@/lib/dates";
import { money } from "@/lib/format";
import { VAT_KIND_LABEL } from "@/lib/reports/definitions";
import { generalLedger } from "@/lib/services/gl";
import { firstVatDate, vatReturn, type VatRow } from "@/lib/services/vat";

export async function generateMetadata() {
  return { title: (await getT())("Monthly VAT") };
}

/** The month's VAT return: VAT on sales less VAT paid on purchases, what to pay the tax authority (ETA). */
export default async function VatPage({ searchParams }: PageProps<"/reports/vat">) {
  const t = await getT();
  const gl = await generalLedger();
  const months = monthsSince(firstVatDate(gl), today());
  const asked = (await searchParams).month;
  const month = months.find((m) => m.key === asked)?.key ?? months[0].key;
  const [y, m] = month.split("-").map(Number);
  const from = new Date(Date.UTC(y, m - 1, 1));
  const to = new Date(Date.UTC(y, m, 0));
  const r = vatReturn(gl, from, to);
  const owed = (v: Decimal) => (v.gte(0) ? t("EGP {amount} to pay", { amount: money(v) }) : t("EGP {amount} in credit", { amount: money(v.neg()) }));

  const rows = (list: VatRow[]) =>
    list.map((row, i) => (
      <tr key={`${row.ref}-${i}`}>
        <td className="whitespace-nowrap">{t.date(row.date)}</td>
        <td>{row.href ? <RowLink href={row.href}>{row.ref}</RowLink> : row.ref}</td>
        <td>{t(VAT_KIND_LABEL[row.kind])}</td>
        <td className="max-w-xs truncate text-slate-600" title={row.memo}>{row.memo}</td>
        <td className="num">{row.base ? money(row.base) : "—"}</td>
        <td className="num font-medium">{money(row.vat)}</td>
      </tr>
    ));
  const head = (
    <tr>
      <th>{t("Date")}</th>
      <th>{t("Document")}</th>
      <th>{t("Type")}</th>
      <th>{t("Details")}</th>
      <th className="num">{t("Amount before VAT")}</th>
      <th className="num">{t("VAT")}</th>
    </tr>
  );

  return (
    <>
      <PageHeader
        title={t("Monthly VAT")}
        subtitle={t("VAT on sales less VAT paid on purchases: what to pay the tax authority for the month")}
        actions={<ExportButtons report="vat" query={{ month }} />}
      />
      <Card className="mb-4">
        <form className="flex flex-wrap items-end gap-3 text-sm">
          <label>
            <span className="mb-1 block text-slate-600">{t("Month")}</span>
            <div className="w-44">
              <SearchSelect name="month" defaultValue={month} aria-label={t("Month")} options={months.map((o) => ({ value: o.key, label: t.date(new Date(`${o.key}-01T00:00:00Z`)).slice(3) }))} />
            </div>
          </label>
          <button className="rounded-lg bg-brand-600 px-4 py-2 font-medium text-white hover:bg-brand-700">{t("Show")}</button>
          <span className="pb-2 text-slate-500">{t.date(from)} – {t.date(to)}</span>
        </form>
      </Card>

      <div className="mb-4 grid gap-4 sm:grid-cols-3">
        <Stat label={t("VAT on sales")} value={`EGP ${money(r.outputVat)}`} hint={t("On sales of EGP {amount} before VAT", { amount: money(r.salesBase) })} />
        <Stat label={t("VAT paid on purchases")} value={`EGP ${money(r.inputVat)}`} hint={t("Import VAT, expenses and assets")} />
        <Stat
          label={r.net.gte(0) ? t("VAT to pay for this month") : t("VAT credit for this month")}
          value={`EGP ${money(r.net.abs())}`}
          tone={r.net.gt(0) ? "warn" : "good"}
          hint={r.net.gte(0) ? t("Due to the tax authority with the return for {month}", { month: t.date(from).slice(3) }) : t("Carried forward against next month's VAT")}
        />
      </div>

      <Card title={t("VAT on sales")} padded={false} className="mb-4">
        <Table head={head} empty={t("No sales with VAT in this month.")} footer={r.sales.length > 0 && <tr><td colSpan={4}>{t("Total")}</td><td className="num">{money(r.salesBase)}</td><td className="num">{money(r.outputVat)}</td></tr>}>
          {rows(r.sales)}
        </Table>
      </Card>

      <Card title={t("VAT paid on purchases")} padded={false} className="mb-4">
        <Table head={head} empty={t("No purchases with VAT in this month.")} footer={r.purchases.length > 0 && <tr><td colSpan={5}>{t("Total")}</td><td className="num">{money(r.inputVat)}</td></tr>}>
          {rows(r.purchases)}
        </Table>
      </Card>

      <Card title={t("Balance with the tax authority")}>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[1fr_auto]">
          <dt className="text-slate-600">{t("From earlier months")}</dt>
          <dd className="num">{owed(r.opening)}</dd>
          <dt className="text-slate-600">{t("This month's VAT")}</dt>
          <dd className="num">{owed(r.net)}</dd>
          {r.other.map((o, i) => (
            <div key={i} className="contents">
              <dt className="text-slate-600">
                {o.href ? <RowLink href={o.href}>{o.ref}</RowLink> : o.ref} · {o.memo}
              </dt>
              <dd className="num">{o.vat.isNeg() ? `− ${money(o.vat.neg())}` : `+ ${money(o.vat)}`}</dd>
            </div>
          ))}
          <dt className="border-t border-slate-200 pt-2 font-semibold">{t("At the end of the month")}</dt>
          <dd className="num border-t border-slate-200 pt-2 font-semibold">{owed(r.closing)}</dd>
        </dl>
        <p className="mt-3 text-xs text-slate-500">
          {t("When you pay the VAT, record it as a journal entry: debit 2210 VAT on sales, credit the bank. It then shows here and brings the balance to zero.")}
        </p>
      </Card>
    </>
  );
}
