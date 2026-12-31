import { InvoiceNumber } from "@/app/(app)/invoices/status";
import { Badge, ButtonLink, Card, PageHeader, RowLink, Stat, Table, NameLink } from "@/components/ui";
import { invoiceTotals } from "@/lib/costing";
import { today } from "@/lib/dates";
import { money, pct, qty } from "@/lib/format";
import { bestSellers, bestSellerSort, BEST_SELLER_SORTS, dashboardStats } from "@/lib/services/reports";
import Link from "next/link";
import { customerAccounts, supplierAccounts, totalsByCurrency } from "@/lib/services/accounts";
import Decimal from "decimal.js";
import { StatusBadge } from "./shipments/status";
import { getT } from "@/i18n/server";
import { lowStock } from "@/lib/services/alerts";
import { chequesDue } from "@/lib/services/cheques";
import { dailyBudget } from "@/lib/services/rankings";
import { ExportButtons } from "@/components/export-buttons";
import { batchName } from "@/lib/services/batches";
import { isCloud, isDesktop } from "@/lib/desktop/config";
import { offsiteStatus, offsiteTarget } from "@/lib/desktop/offsite";
import { currentAccess } from "@/lib/auth";
import { getIndustry } from "@/lib/services/industry";
import { can, canEditPath, seesMoney, view } from "@/lib/permissions";

const BEST_LABEL = { amount: "Amount", margin: "Margin", qty: "Quantity" } as const;

export default async function Dashboard({ searchParams }: PageProps<"/">) {
  const t = await getT();
  const best = bestSellerSort((await searchParams).best);
  // Each part of the dashboard shows only to a role that opens the page it comes from.
  const access = await currentAccess();
  const industry = await getIndustry();
  // Expiring batches only matter to a trade whose goods expire, such as chemicals.
  const sees = (area: string) => can(access, view(area)) && (area !== "expiry" || industry.tracksExpiry);
  const [s, customers, suppliers, due, low, budget] = await Promise.all([dashboardStats(), customerAccounts(), supplierAccounts(), chequesDue(7), lowStock(), dailyBudget()]);
  const sum = (cs: { amount: { toString(): string } }[]) => cs.reduce((total, c) => total.plus(c.amount.toString()), new Decimal(0));
  const dueCheques = [...due.received.map((c) => ({ ...c, party: c.customer?.name ?? "" })), ...due.issued.map((c) => ({ ...c, party: c.supplier?.name ?? "" }))].sort(
    (a, b) => a.dueDate.getTime() - b.dueDate.getTime() || a.id - b.id,
  );
  const owedToUs = customers.reduce((sum, a) => sum.plus(Decimal.max(a.balance, 0)), new Decimal(0));
  const overdueToUs = customers.reduce((sum, a) => sum.plus(a.overdue), new Decimal(0));
  const weOwe = totalsByCurrency(suppliers.flatMap((x) => x.accounts).filter((a) => a.balance.gt(0)));
  const now = today();
  const month = t(now.toLocaleString("en-US", { month: "long", timeZone: "UTC" }));
  // Online, the off-site copy is the backup bucket; with none set up there is nothing to watch here (Sharing and backups says so).
  const offsite = access.admin && isDesktop() && (!isCloud() || offsiteTarget()) ? offsiteStatus() : null;

  return (
    <>
      <PageHeader
        title={t("Dashboard")}
        subtitle={t.date(now)}
        actions={
          <>
            {sees("profit") && <ExportButtons report="dashboard" />}
            {canEditPath(access, "/shipments/new") && <ButtonLink href="/shipments/new" variant="secondary">{t("New shipment")}</ButtonLink>}
            {canEditPath(access, "/invoices/new") && <ButtonLink href="/invoices/new">{t("New invoice")}</ButtonLink>}
          </>
        }
      />

      {offsite && <OffsiteLine status={offsite} cloud={isCloud()} t={t} />}

      {(sees("profit") || sees("accounts")) && <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {sees("profit") && budget.periods.map((p) => (
          <Stat
            key={p.key}
            label={t("Net profit {period}", { period: t(p.label).toLowerCase() })}
            value={<span dir="ltr">{t.egp(money(p.netProfit, 0))}</span>}
            tone={p.netProfit.lt(0) ? "warn" : p.netProfit.gt(0) ? "good" : "default"}
            hint={t("Sales {sales} · gross profit {gross}", { sales: money(p.sales, 0), gross: money(p.grossProfit, 0) })}
          />
        ))}
        {sees("accounts") && (
          <Stat
            label={t("Cash and banks")}
            value={t.egp(money(budget.cash.total, 0))}
            hint={<RowLink href="/accounts">{t("{n} accounts", { n: budget.cash.rows.length })}</RowLink>}
          />
        )}
      </div>}

      {sees("accounts") && <Card title={t("Daily budget")} actions={<span className="text-xs text-slate-500">{t("Foreign currency at the latest shipment rate.")}</span>} padded={false} className="mb-6">
        <div className="grid lg:grid-cols-5">
          <div className="border-slate-100 lg:col-span-3 lg:border-e">
            <Table
              head={<tr><th>{t("Account")}</th><th className="num">{t("Balance")}</th><th className="num">{t("Balance (EGP)")}</th></tr>}
              empty={t("Add your bank accounts and cash box")}
              footer={budget.cash.rows.length > 0 && <tr><td>{t("Total")}</td><td /><td className="num">{money(budget.cash.total, 0)}</td></tr>}
            >
              {budget.cash.rows.map((r) => (
                <tr key={r.id}>
                  <td><RowLink href={`/accounts/${r.id}`}>{r.name}</RowLink><span className="ms-2 text-xs text-slate-500">{t(r.kind === "BANK" ? "Bank" : "Cash")}</span></td>
                  <td className={`num ${r.balance.lt(0) ? "text-red-700" : ""}`}>{r.currency} {money(r.balance)}</td>
                  <td className="num">{r.egp ? money(r.egp, 0) : <span className="text-xs text-amber-700">{t("No rate yet")}</span>}</td>
                </tr>
              ))}
            </Table>
          </div>
          <dl className="space-y-2.5 p-5 text-sm lg:col-span-2">
            {[
              { label: "Cash and banks", value: budget.cash.total, href: "/accounts" },
              { label: "Stock at landed cost", value: budget.stockValue, href: "/stock" },
              { label: "Customers owe you", value: budget.receivable, href: "/receivables" },
              { label: "You owe suppliers", value: budget.payable.neg(), href: "/payables" },
            ].map((x) => (
              <div key={x.label} className="flex justify-between gap-4">
                <dt><a href={x.href} className="text-slate-600 hover:underline">{t(x.label)}</a></dt>
                <dd dir="ltr" className={`num ${x.value.lt(0) ? "text-red-700" : ""}`}>{x.value.lt(0) ? "−" : ""}{money(x.value.abs(), 0)}</dd>
              </div>
            ))}
            <div className="flex justify-between gap-4 border-t border-slate-200 pt-2.5 font-semibold">
              <dt>{t("Net position")}</dt>
              <dd dir="ltr" className="num">{t.egp(money(budget.net, 0))}</dd>
            </div>
          </dl>
        </div>
      </Card>}

      {(sees("profit") || (sees("stock") && seesMoney(access)) || sees("expiry")) && <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {sees("profit") && <Stat label={t("Sales in {month}", { month })} value={t.egp(money(s.salesThisMonth, 0))} hint={t("Before VAT")} />}
        {sees("profit") && <Stat label={t("Gross margin in {month}", { month })} value={t.egp(money(s.marginThisMonth, 0))} hint={s.salesThisMonth.isZero() ? t("No sales yet") : t("{pct} of sales", { pct: pct(s.marginPctThisMonth) })} tone="good" />}
        {sees("stock") && seesMoney(access) && <Stat label={t("Stock value")} value={t.egp(money(s.stockValue, 0))} hint={t("At landed cost")} />}
        {sees("expiry") && <Stat label={t("Batches expiring in 90 days")} value={s.expiring.length} tone={s.expiring.length ? "warn" : "default"} hint={<RowLink href="/reports/expiry">{t("See them")}</RowLink>} />}
      </div>}

      {(sees("receivables") || sees("payables")) && <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {sees("receivables") && <Stat label={t("Customers owe you")} value={t.egp(money(owedToUs, 0))} hint={<RowLink href="/receivables">{t("By customer")}</RowLink>} />}
        {sees("receivables") && <Stat label={t("Overdue from customers")} value={t.egp(money(overdueToUs, 0))} tone={overdueToUs.gt(0) ? "warn" : "default"} hint={t("{n} customers late", { n: customers.filter((a) => a.overdue.gt(0)).length })} />}
        {sees("payables") && <Stat label={t("You owe suppliers")} value={weOwe.length ? weOwe.map((w) => <div key={w.currency}>{w.currency} {money(w.balance, 0)}</div>) : t("Nothing")} hint={<RowLink href="/payables">{t("By supplier")}</RowLink>} />}
        {sees("payables") && (
          <Stat
            label={t("Overdue to suppliers")}
            value={weOwe.some((w) => w.overdue.gt(0)) ? weOwe.filter((w) => w.overdue.gt(0)).map((w) => <div key={w.currency}>{w.currency} {money(w.overdue, 0)}</div>) : t("None")}
            tone={weOwe.some((w) => w.overdue.gt(0)) ? "warn" : "default"}
          />
        )}
      </div>}

      {(sees("cheques") || sees("low-stock")) && <div className="mb-6 grid gap-4 sm:grid-cols-3">
        {sees("cheques") && (
          <Stat
            label={t("Cheques to collect in 7 days")}
            value={t.egp(money(sum(due.received), 0))}
            tone={due.received.length ? "warn" : "default"}
            hint={<RowLink href="/cheques?tab=received">{t("{n} cheques", { n: due.received.length })}</RowLink>}
          />
        )}
        {sees("cheques") && (
          <Stat
            label={t("Cheques to pay in 7 days")}
            value={t.egp(money(sum(due.issued), 0))}
            tone={due.issued.length ? "warn" : "default"}
            hint={<RowLink href="/cheques?tab=issued">{t("{n} cheques", { n: due.issued.length })}</RowLink>}
          />
        )}
        {sees("low-stock") && (
          <Stat
            label={t("Products running low")}
            value={low.length}
            tone={low.some((r) => r.short.gt(0)) ? "warn" : "default"}
            hint={<RowLink href="/reports/low-stock">{low.some((r) => r.short.gt(0)) ? t("{n} still to order", { n: low.filter((r) => r.short.gt(0)).length }) : t("See them")}</RowLink>}
          />
        )}
      </div>}

      <div className="grid gap-6 lg:grid-cols-2">
        {sees("cheques") && dueCheques.length > 0 && (
          <Card title={t("Cheques due in 7 days")} actions={<RowLink href="/cheques">{t("All")}</RowLink>} padded={false} className="lg:col-span-2">
            <Table head={<tr><th>{t("Cheque")}</th><th>{t("From or to")}</th><th>{t("Due")}</th><th className="num">{t("Amount (EGP)")}</th></tr>}>
              {dueCheques.map((c) => (
                <tr key={c.id}>
                  <td><RowLink href={`/cheques/${c.id}`}>{c.chequeNo}</RowLink>{c.bank && <span className="ms-2 inline-block text-xs text-slate-500">{c.bank}</span>}</td>
                  <td>{c.direction === "RECEIVED" ? t("From {name}", { name: c.party }) : t("To {name}", { name: c.party })}</td>
                  <td className={c.dueDate < now ? "font-medium text-red-700" : ""}>{t.date(c.dueDate)}</td>
                  <td className={`num ${c.direction === "ISSUED" ? "text-slate-600" : ""}`}>{c.direction === "ISSUED" ? "−" : ""}{money(c.amount)}</td>
                </tr>
              ))}
            </Table>
          </Card>
        )}
        {sees("shipments") && (
          <Card title={t("Shipments on the way")} actions={<RowLink href="/shipments">{t("All")}</RowLink>} padded={false}>
            <Table head={<tr><th>{t("Shipment")}</th><th>{t("Supplier")}</th><th>{t("ETA")}</th><th>{t("Status")}</th></tr>} empty={t("Nothing on the way.")}>
              {s.openShipments.map((sh) => {
                const late = sh.eta && sh.eta < now;
                return (
                  <tr key={sh.id}>
                    <td><RowLink href={`/shipments/${sh.id}`}>{sh.ref}</RowLink></td>
                    <td><NameLink href={`/suppliers/${sh.supplierId}`}>{sh.supplier.name}</NameLink></td>
                    <td className={late ? "font-medium text-amber-700" : ""}>{t.date(sh.eta)}{late && ` · ${t("late")}`}</td>
                    <td><StatusBadge status={sh.status} /></td>
                  </tr>
                );
              })}
            </Table>
          </Card>
        )}

        {sees("margin") && (
          <Card
            title={t("Best sellers in {month}", { month })}
            actions={
              <div className="flex items-center gap-2">
                <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs" role="group" aria-label={t("Rank by")}>
                  {BEST_SELLER_SORTS.map((k) => (
                    <Link key={k} href={k === "amount" ? "/" : `/?best=${k}`} scroll={false} aria-pressed={best === k} className={`rounded-md px-2 py-1 ${best === k ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
                      {t(BEST_LABEL[k])}
                    </Link>
                  ))}
                </div>
                <RowLink href="/reports/margin">{t("Margins")}</RowLink>
              </div>
            }
            padded={false}
          >
            <Table
              head={<tr><th>{t("Product")}</th><th className={`num ${best === "amount" ? "text-slate-900" : ""}`}>{t("Sales")}</th><th className={`num ${best === "margin" ? "text-slate-900" : ""}`}>{t("Margin")}</th><th className={`num ${best === "qty" ? "text-slate-900" : ""}`}>{t("Quantity")}</th></tr>}
              empty={t("No sales this month yet.")}
            >
              {bestSellers(s.monthItems, best).map((r) => (
                <tr key={r.key}>
                  <td>{r.label}</td>
                  <td className={`num ${best === "amount" ? "font-medium" : ""}`}>{money(r.revenue, 0)}</td>
                  <td className={`num ${best === "margin" ? "font-medium" : ""}`}>
                    {money(r.margin, 0)}
                    <div className="text-xs text-slate-500">{pct(r.marginPct)}</div>
                  </td>
                  <td className={`num whitespace-nowrap ${best === "qty" ? "font-medium" : ""}`}>{qty(r.qty)} {r.unit ? t(r.unit) : ""}</td>
                </tr>
              ))}
            </Table>
          </Card>
        )}

        {sees("invoices") && (
          <Card title={t("Latest invoices")} actions={<RowLink href="/invoices">{t("All")}</RowLink>} padded={false}>
            <Table head={<tr><th>{t("Invoice")}</th><th>{t("Customer")}</th><th>{t("Date")}</th><th className="num">{t("Total")}</th></tr>} empty={t("No invoices yet.")}>
              {s.recentInvoices.map((i) => (
                <tr key={i.id}>
                  <td><RowLink href={`/invoices/${i.id}`}><InvoiceNumber number={i.number} /></RowLink></td>
                  <td><NameLink href={`/customers/${i.customerId}`}>{i.customer.name}</NameLink></td>
                  <td>{t.date(i.date)}</td>
                  <td className="num">{money(invoiceTotals(i.lines, i.vatRate.toString(), i.whtRate.toString()).due, 0)}</td>
                </tr>
              ))}
            </Table>
          </Card>
        )}

        {sees("expiry") && (
          <Card title={t("Expiring soon")} actions={<RowLink href="/reports/expiry">{t("All")}</RowLink>} padded={false}>
            <Table head={<tr><th>{t("Batch")}</th><th>{t("Product")}</th><th>{t("Expiry")}</th><th className="num">{t("On hand")}</th></tr>} empty={t("No batches expire in the next 90 days.")}>
              {s.expiring.slice(0, 6).map((l) => (
                <tr key={l.id}>
                  <td><RowLink href={`/stock/batches/${l.id}`}>{batchName(l)}</RowLink></td>
                  <td><NameLink href={`/products/${l.itemId}`}>{l.item.name}</NameLink></td>
                  <td>{l.expiryDate! < now ? <Badge color="red">{t("Expired")}</Badge> : t.date(l.expiryDate)}</td>
                  <td className="num">{qty(l.qtyOnHand)} {l.item.unit}</td>
                </tr>
              ))}
            </Table>
          </Card>
        )}
      </div>
    </>
  );
}

/** The Windows app's off-site backup: a quiet line when it is fine, a red alert when it isn't. */
function OffsiteLine({ status, cloud, t }: { status: ReturnType<typeof offsiteStatus>; cloud: boolean; t: Awaited<ReturnType<typeof getT>> }) {
  const time = (d: Date) => `${t.date(d)} ${d.toTimeString().slice(0, 5)}`;
  if (status.state === "ok" && status.lastCopyAt) {
    return (
      <p className="-mt-2 mb-4 text-sm text-slate-500">
        <span className="me-1.5 inline-block h-2 w-2 rounded-full bg-emerald-500" />
        {t("Last off-site backup: {when}", { when: time(status.lastCopyAt) })}
      </p>
    );
  }
  return (
    <div role="alert" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
      <div>
        <p className="font-semibold">
          {status.state === "off"
            ? t("Backups are only on this computer")
            : status.lastCopyAt
              ? t("No off-site backup since {when}", { when: time(status.lastCopyAt) })
              : t("No off-site backup made yet")}
        </p>
        <p>{status.state === "stale" && status.error
            ? t.message(status.error)
            : cloud
              ? t("If the server loses its disk, the data goes with it. Check the backup bucket settings in Railway.")
              : t("If this computer is lost or broken, the data goes with it. Set up a Google Drive or OneDrive copy.")}</p>
      </div>
      <ButtonLink href="/settings/desktop" variant="secondary">{t("Fix it")}</ButtonLink>
    </div>
  );
}
