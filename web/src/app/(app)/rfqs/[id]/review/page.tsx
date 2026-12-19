import { notFound, redirect } from "next/navigation";
import { ActionForm, Submit } from "@/components/forms";
import { Badge, ButtonLink, Card, PageHeader, RowLink, Table } from "@/components/ui";
import { db } from "@/lib/db";
import { money, qty } from "@/lib/format";
import { analyseRfq, orderPlan, type Flag } from "@/lib/services/rfq";
import { getT } from "@/i18n/server";
import type { T } from "@/i18n/core";
import type Decimal from "decimal.js";
import { orderSuggested } from "../../actions";
import { OrderSteps } from "../../steps";

export async function generateMetadata({ params }: PageProps<"/rfqs/[id]/review">) {
  const t = await getT();
  const id = Number((await params).id);
  const rfq = Number.isInteger(id) ? await db.rfq.findUnique({ where: { id }, select: { number: true } }) : null;
  return { title: rfq ? `${t("Review purchase orders")} · ${rfq.number}` : t("Review purchase orders") };
}

/** Totals like "1,250 kg + 200 L": units are never added together. */
function quantities(list: { unit: string; qty: Decimal }[], t: T) {
  return list.map((x) => `${qty(x.qty)} ${t(x.unit)}`).join(" + ");
}

/** Only what is worth a second look before ordering. */
function warning(f: Flag, t: T) {
  switch (f.kind) {
    case "expired": return t("Price expired {date}, confirm it with them", { date: t.date(f.date) });
    case "late": return t("Arrives about {date}, after it's needed", { date: t.date(f.arrives) });
    case "moq": return t("Ordering their minimum");
    default: return null;
  }
}

export default async function RfqReviewPage({ params }: PageProps<"/rfqs/[id]/review">) {
  const t = await getT();
  const id = Number((await params).id);
  if (!Number.isInteger(id) || !(await db.rfq.count({ where: { id } }))) notFound();
  const a = await analyseRfq(id);
  if (a.rfq.status !== "OPEN") redirect(`/rfqs/${id}`);
  const plan = orderPlan(a);
  const skipped = a.lines.filter((l) => !(l.chosen ?? l.best));
  const n = plan.orders.length;
  const supplierCount = new Set(plan.orders.map((o) => o.supplierId)).size;

  return (
    <>
      <PageHeader
        title={t("Review purchase orders")}
        subtitle={<>{a.rfq.number} · {t.date(a.rfq.date)}</>}
        back={{ href: `/rfqs/${id}`, label: a.rfq.number }}
        actions={n > 0 && <ButtonLink href={`/rfqs/${id}/review/sheet`} variant="secondary">{t("Download review sheet")}</ButtonLink>}
      />
      <div className="mb-5"><OrderSteps step={2} /></div>

      {n === 0 ? (
        <Card>
          <p className="text-sm text-slate-600">{t("Choose a supplier for at least one product first.")}</p>
          <div className="mt-4"><ButtonLink href={`/rfqs/${id}`} variant="secondary">{t("Back to choosing suppliers")}</ButtonLink></div>
        </Card>
      ) : (
        <>
          <div className="mb-6 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-sm text-slate-500">{t("Purchase orders")}</div>
              <div className="mt-1 text-2xl font-semibold text-slate-900">{n}</div>
              <div className="mt-1 text-xs text-slate-500">{supplierCount === 1 ? t("1 supplier") : t("{n} suppliers", { n: supplierCount })}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-sm text-slate-500">{t("Total weight")}</div>
              <div className="num mt-1 text-start text-2xl font-semibold text-slate-900" dir="ltr">{quantities(plan.quantities, t)}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-sm text-slate-500">{t("Total price")}</div>
              <div className="num mt-1 text-start text-2xl font-semibold text-slate-900" dir="ltr">{plan.amounts.map((x) => `${x.currency} ${money(x.amount)}`).join(" + ")}</div>
              {plan.landed && <div className="mt-1 text-xs text-slate-500">{t("about EGP {amount} landed in Egypt", { amount: money(plan.landed, 0) })}</div>}
            </div>
          </div>

          <div className="space-y-6">
            {plan.orders.map((o) => (
              <Card
                key={`${o.supplierId}-${o.currency}`}
                padded={false}
                title={<span className="flex flex-wrap items-center gap-2"><span className="text-base">{o.supplierName}</span><Badge color="blue">{o.currency}</Badge></span>}
                actions={
                  <span className="text-xs text-slate-500">
                    {[
                      o.lines.length === 1 ? t("1 product") : t("{n} products", { n: o.lines.length }),
                      o.leadTimeDays != null && t("{n} days", { n: o.leadTimeDays }),
                      o.paymentTermsDays ? t("{days} days credit", { days: o.paymentTermsDays }) : null,
                      ...o.incoterms,
                    ].filter(Boolean).join(" · ")}
                  </span>
                }
              >
                <Table
                  head={
                    <tr>
                      <th>{t("Product")}</th>
                      <th className="num">{t("Quantity")}</th>
                      <th className="num">{t("Unit price")}</th>
                      <th className="num">{t("Amount ({currency})", { currency: o.currency })}</th>
                      <th className="num">{t("Landed (EGP)")}</th>
                    </tr>
                  }
                  footer={
                    <tr>
                      <td>{t("Total")}</td>
                      <td className="num whitespace-nowrap">{quantities(o.quantities, t)}</td>
                      <td />
                      <td className="num whitespace-nowrap">{money(o.amount)}</td>
                      <td className="num whitespace-nowrap">{o.landed ? money(o.landed, 0) : "—"}</td>
                    </tr>
                  }
                >
                  {o.lines.map((l) => {
                    const warnings = l.flags.map((f) => warning(f, t)).filter((x) => x !== null);
                    return (
                      <tr key={l.lineId} className="align-top">
                        <td>
                          <div className="flex flex-wrap items-center gap-2">
                            <RowLink href={`/products/${l.itemId}`}>{l.name}</RowLink>
                            {l.chosen ? <Badge color="blue">{t("Your choice")}</Badge> : <Badge color="green">{t("Suggested")}</Badge>}
                          </div>
                          {warnings.length > 0 && <div className="mt-1 flex flex-wrap gap-1">{warnings.map((w, i) => <Badge key={i} color="amber">{w}</Badge>)}</div>}
                        </td>
                        <td className="num whitespace-nowrap">{qty(l.qty)} {t(l.unit)}</td>
                        <td className="num whitespace-nowrap">{money(l.unitPrice)}</td>
                        <td className="num whitespace-nowrap">{money(l.amount)}</td>
                        <td className="num whitespace-nowrap">{l.landed ? money(l.landed, 0) : "—"}</td>
                      </tr>
                    );
                  })}
                </Table>
              </Card>
            ))}
          </div>

          {skipped.length > 0 && (
            <div className="mt-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              {t("Not ordered, no offer to compare yet: {products}", { products: skipped.map((l) => l.name).join(", ") })}
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-start justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
            <ButtonLink href={`/rfqs/${id}`} variant="secondary">{t("Back to choosing suppliers")}</ButtonLink>
            <ActionForm action={orderSuggested.bind(null, id)} className="flex flex-col items-end gap-1">
              <Submit>{n === 1 ? t("Confirm 1 purchase order") : t("Confirm {n} purchase orders", { n })}</Submit>
            </ActionForm>
          </div>
        </>
      )}
    </>
  );
}
