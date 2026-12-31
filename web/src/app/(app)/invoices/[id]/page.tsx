import Decimal from "decimal.js";
import { NextStep, Steps } from "@/components/steps";
import { notFound } from "next/navigation";
import { ActionForm, Field, Select, Submit, TextArea } from "@/components/forms";
import { Badge, ButtonLink, Card, PageHeader, RowLink, Table } from "@/components/ui";
import { invoiceTotals } from "@/lib/costing";
import { toInputDate, today } from "@/lib/dates";
import { db } from "@/lib/db";
import { money, pct, qty } from "@/lib/format";
import { daysLate } from "@/lib/ledger";
import { customerAccounts } from "@/lib/services/accounts";
import { creditCheck } from "@/lib/services/credit";
import { currentUser } from "@/lib/auth";
import { addLine, cancelInvoice, checkEta, deleteDraft, postInvoice, removeLine, saveEtaDetails, updateInvoice, updateLine } from "../actions";
import { EtaBadge, InvoiceNumber, InvoiceStatusBadge } from "../status";
import { etaSettings, PO_NO_MAX, prepare } from "@/lib/services/einvoice";
import { EtaSend } from "@/components/eta-send";
import { shareUrl, signingMode } from "@/lib/eta/client";
import { getT } from "@/i18n/server";
import { batchName, expiresSoon, isExpired } from "@/lib/services/batches";
import { LineForm } from "./line-form";
import { priceHints } from "@/lib/services/price-history";
import { InvoiceCreditNotes } from "../../credit-notes/invoice-card";
import { creditTotals } from "@/lib/services/credits";
import { isDraftNumber } from "@/lib/services/invoice-numbers";
import { availability, NOTHING, shortages } from "@/lib/services/reservations";
import { stockOnDateProblems } from "@/lib/services/inventory";
import { LineInput, LineSave } from "@/components/line-edit";
import { RemoveIconButton } from "@/components/line-buttons";
import { userCan } from "@/lib/permissions";
import { CustomerPicker } from "@/app/(app)/customers/picker";

export default async function InvoicePage({ params }: PageProps<"/invoices/[id]">) {
  const t = await getT();
  const id = Number((await params).id);
  const inv = await db.invoice.findUnique({
    where: { id },
    include: { customer: true, quote: true, deliveryNote: true, lines: { include: { item: true, lot: true, moves: { include: { lot: true } } }, orderBy: { id: "asc" } } },
  });
  if (!inv) notFound();
  const isDraft = inv.status === "DRAFT";
  const taxed = inv.kind === "TAXED";
  const totals = invoiceTotals(inv.lines, inv.vatRate.toString(), inv.whtRate.toString());

  // What the stock on the invoice's date can't cover. Posting refuses it, so it is shown first, and those
  // products aren't listed again as reserved for others.
  const missing = isDraft ? await stockOnDateProblems(inv.lines, inv.date) : [];
  const missingIds = new Set(missing.map((m) => m.itemId));
  const [items, lots, customers, free, short] = isDraft
    ? await Promise.all([
        db.item.findMany({ where: { active: true }, orderBy: { name: "asc" } }),
        // Batches not yet in, or already expired, on the invoice date can't be sold, so they aren't offered.
        db.lot.findMany({ where: { qtyOnHand: { gt: 0 }, receivedDate: { lte: inv.date }, OR: [{ expiryDate: null }, { expiryDate: { gte: inv.date } }] }, include: { item: true }, orderBy: [{ expiryDate: "asc" }, { receivedDate: "asc" }] }),
        db.customer.findMany({ orderBy: { name: "asc" } }),
        // What is free to sell, leaving out what this draft itself holds.
        availability(undefined, { invoiceId: inv.id }, inv.date),
        shortages(inv.lines.filter((l) => !missingIds.has(l.itemId)), { invoiceId: inv.id }, inv.date),
      ])
    : [[], [], [], new Map(), []];
  const hints = isDraft ? await priceHints(items.map((i) => i.id), inv.customerId) : new Map();

  // Cost of what was sold, from the exact lots used.
  const lineCost = (l: (typeof inv.lines)[number]) => l.moves.reduce((s, m) => s.plus(new Decimal(m.qty.toString()).neg().times(m.unitCostEgp.toString())), new Decimal(0));
  const cost = inv.lines.reduce((s, l) => s.plus(lineCost(l)), new Decimal(0));
  const margin = totals.net.minus(cost);
  const bill = inv.status === "POSTED" ? (await customerAccounts({ id: inv.customerId }))[0].bills.find((b) => b.key === `inv:${inv.id}`) : undefined;
  const late = bill && bill.outstanding.gt(0) ? daysLate(bill.dueDate, today()) : 0;
  const credited = bill ? (await db.creditNote.findMany({ where: { invoiceId: inv.id, status: "POSTED" }, include: { lines: true } })).reduce((s, n) => s.plus(creditTotals(n).due), new Decimal(0)) : new Decimal(0);
  const [credit, user] = await Promise.all([isDraft ? creditCheck(inv.customerId, totals.due) : null, currentUser()]);
  const isAdmin = user?.role === "ADMIN";
  const anyway = userCan(user, "post-anyway");
  const etaDone = ["SUBMITTED", "VALID"].includes(inv.etaStatus);
  const paidUp = !!bill && bill.outstanding.lte(0);
  // Draft, posted, sent to the tax authority (taxed only), paid.
  const stepNames = taxed ? [t("Draft"), t("Posted"), t("Sent to the tax authority"), t("Paid in full")] : [t("Draft"), t("Posted"), t("Paid in full")];
  const step = isDraft ? 0 : taxed ? (!etaDone ? 1 : paidUp ? 4 : 2) : paidUp ? 3 : 1;
  const etaMissing = taxed && inv.status === "POSTED" && ["NOT_SENT", "REJECTED", "INVALID"].includes(inv.etaStatus) ? (await prepare(inv.id)).problems : [];

  return (
    <>
      <PageHeader
        title={<span className="flex items-center gap-3"><InvoiceNumber number={inv.number} /> <InvoiceStatusBadge status={inv.status} />{!taxed && <Badge color="gray">{t("Non-taxed")}</Badge>}</span>}
        subtitle={<><RowLink href={`/customers/${inv.customerId}`}>{inv.customer.name}</RowLink> · {t.date(inv.date)}{inv.deliveryNote ? <> · {t("Delivery note")} <RowLink href={`/delivery-notes/${inv.deliveryNote.id}`}>{inv.deliveryNote.number}</RowLink></> : inv.deliveryNoteNo && <> · {t("Delivery note {no}", { no: inv.deliveryNoteNo })}</>}{inv.supplyDate && <> · {t("Supplied {date}", { date: t.date(inv.supplyDate) })}</>}{inv.customerPoNo && <> · {t("Customer PO {no}", { no: inv.customerPoNo })}</>}{inv.salesOrderNo && <> · {t("Sales order {no}", { no: inv.salesOrderNo })}</>}{inv.quote && <> · {t("From quotation")} <RowLink href={`/quotes/${inv.quote.id}`}>{inv.quote.number}</RowLink></>}</>}
        back={{ href: "/invoices", label: t("Invoices") }}
        actions={!isDraft && <ButtonLink href={`/print/invoices/${inv.id}`} variant="secondary">{t("Print")}</ButtonLink>}
      />

      {inv.status !== "CANCELLED" && <Steps steps={stepNames} current={step} />}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card padded={false}>
            <Table
              head={<tr><th>{t("Product")}</th><th className="num">{t("Qty")}</th><th className="num">{t("Price")}</th><th className="num">{t("Amount")}</th>{!isDraft && <th className="num">{t("Margin")}</th>}<th /></tr>}
              empty={t("No products on this invoice yet.")}
              footer={
                inv.lines.length > 0 && (
                  <>
                    <tr className="font-normal"><td colSpan={3}>{t("Subtotal")}</td><td className="num">{money(totals.net)}</td>{!isDraft && <td />}<td /></tr>
                    {taxed && <tr className="font-normal"><td colSpan={3}>{t("VAT {rate}%", { rate: inv.vatRate.toString() })}</td><td className="num">{money(totals.vat)}</td>{!isDraft && <td />}<td /></tr>}
                    <tr className={totals.wht.gt(0) ? "font-normal" : undefined}><td colSpan={3}>{t("Total (EGP)")}</td><td className="num">{money(totals.total)}</td>{!isDraft && <td />}<td /></tr>
                    {totals.wht.gt(0) && (
                      <>
                        <tr className="font-normal"><td colSpan={3}>{t("Withholding tax {rate}% (deducted by the customer)", { rate: inv.whtRate.toString() })}</td><td className="num">-{money(totals.wht)}</td>{!isDraft && <td />}<td /></tr>
                        <tr><td colSpan={3}>{t("Due from the customer (EGP)")}</td><td className="num">{money(totals.due)}</td>{!isDraft && <td />}<td /></tr>
                      </>
                    )}
                  </>
                )
              }
            >
              {inv.lines.map((l) => {
                const amount = new Decimal(l.qty.toString()).times(l.unitPrice.toString());
                const lm = amount.minus(lineCost(l));
                return (
                  <tr key={l.id}>
                    <td>
                      <RowLink href={`/products/${l.itemId}`}>{l.item.name}</RowLink>
                      <div className="text-xs text-slate-500">
                        {l.moves.length > 0
                          ? l.moves.map((m) => (
                              <span key={m.id} className="me-2">
                                <RowLink href={`/stock/batches/${m.lotId}`}>{batchName(m.lot)}</RowLink> ({qty(new Decimal(m.qty.toString()).neg())})
                              </span>
                            ))
                          : l.lot
                            ? t("Batch {no}", { no: batchName(l.lot) })
                            : t("Earliest expiry first")}
                      </div>
                      {isDraft && l.lot && isExpired(l.lot, inv.date) && <div className="text-xs font-medium text-red-700">{t("This batch expired on {date} and can't be sold. Remove the line and choose another.", { date: t.date(l.lot.expiryDate) })}</div>}
                      {isDraft && l.lot && expiresSoon(l.lot, inv.date) && <div className="text-xs text-amber-700">{t("Expires {date}", { date: t.date(l.lot.expiryDate) })}</div>}
                    </td>
                    {isDraft ? (
                      <>
                        <td className="num whitespace-nowrap"><LineInput form={`line-${l.id}`} name="qty" defaultValue={l.qty.toString()} label={t("Qty")} /> {l.item.unit}</td>
                        <td className="num"><LineInput form={`line-${l.id}`} name="unitPrice" defaultValue={l.unitPrice.toString()} label={t("Price")} /></td>
                      </>
                    ) : (
                      <>
                        <td className="num">{qty(l.qty)} {l.item.unit}</td>
                        <td className="num">{money(l.unitPrice)}</td>
                      </>
                    )}
                    <td className="num">{money(amount)}</td>
                    {!isDraft && <td className={`num ${lm.lt(0) ? "text-red-700" : "text-slate-600"}`}>{amount.isZero() ? "" : pct(lm.div(amount).times(100))}</td>}
                    <td className="whitespace-nowrap text-end">
                      {isDraft && (
                        <div className="flex items-start justify-end gap-1">
                          <LineSave id={`line-${l.id}`} action={updateLine.bind(null, inv.id, l.id)} />
                          <form action={removeLine.bind(null, inv.id, l.id)}>
                            <RemoveIconButton label={t("Remove")} />
                          </form>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </Table>
            {isDraft && (
              <div className="border-t border-slate-100 p-4">
                <LineForm
                  action={addLine.bind(null, inv.id)}
                  customer={inv.customer.name}
                  items={items.map((i) => {
                    const a = free.get(i.id) ?? NOTHING;
                    return { id: i.id, code: i.code, name: i.name, publicName: i.publicName, otherNames: i.otherNames, cas: i.casNumber, brand: i.brand, modelNo: i.modelNo, unit: i.unit, stock: t("{onHand} {unit} in stock · {reserved} reserved · {free} free", { onHand: qty(a.onHand), reserved: qty(a.reserved), free: qty(a.free), unit: t(i.unit) }), avgCost: a.avgCost ? a.avgCost.toString() : null, hint: hints.get(i.id) };
                  })}
                  lots={lots.map((l) => ({
                    id: l.id,
                    itemId: l.itemId,
                    cost: l.unitCostEgp.toString(),
                    label: `${batchName(l)} · ${qty(l.qtyOnHand)} ${l.item.unit}${l.expiryDate ? ` · ${t("exp {date}", { date: t.date(l.expiryDate) })}` : ""}${expiresSoon(l, inv.date) ? ` · ${t("expires soon")}` : ""}`,
                  }))}
                />
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          {isDraft ? (
            <>
              <NextStep title={t("Next: post the invoice")}>
                <ActionForm action={postInvoice.bind(null, inv.id)}>
                  <p className="text-sm text-slate-600">{t("Posting takes the stock out of the batches and fixes the invoice. You can cancel it later if needed.")}</p>
                  {missing.length > 0 && (
                    <div className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
                      <p className="font-medium">{t("Not enough stock on the invoice's date:")}</p>
                      {missing.map((m) => <p key={m.message}>{t.message(m.message)}</p>)}
                    </div>
                  )}
                  {short.length > 0 && (
                    <div className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
                      <p className="font-medium">{t("Some of this stock is reserved for other customers:")}</p>
                      {short.map((w) => <p key={w}>{t.message(w)}</p>)}
                      {anyway ? (
                        <label className="mt-2 flex items-center gap-2 font-medium"><input type="checkbox" name="overReserved" /> {t("Post anyway")}</label>
                      ) : (
                        <p className="mt-1">{t("Only an admin can post it.")}</p>
                      )}
                    </div>
                  )}
                  {credit && credit.warnings.length > 0 && (
                    <div className={`rounded-lg p-3 text-sm ${credit.overLimit ? "bg-red-50 text-red-800" : "bg-amber-50 text-amber-900"}`}>
                      {credit.warnings.map((w) => <p key={w}>{t.message(w)}</p>)}
                      {credit.overLimit && (anyway ? (
                        <label className="mt-2 flex items-center gap-2 font-medium"><input type="checkbox" name="overLimit" /> {t("Post anyway")}</label>
                      ) : (
                        <p className="mt-1">{t("Only an admin can post it.")}</p>
                      ))}
                    </div>
                  )}
                  {/* The amount the customer pays: after the withholding tax they deduct, when there is one. */}
                  <Submit confirm={isDraftNumber(inv.number) ? t("Post this invoice for EGP {amount}? It gets the next {kind} number.", { amount: money(totals.due), kind: taxed ? t("taxed") : t("non-taxed") }) : t("Post {number} for EGP {amount}?", { number: inv.number, amount: money(totals.due) })}>{t("Post invoice")}</Submit>
                </ActionForm>
              </NextStep>
              <Card title={t("Details")}>
                <ActionForm action={updateInvoice.bind(null, inv.id)}>
                  <CustomerPicker customers={customers} defaultValue={inv.customerId} />
                  <Field label={t("Invoice date")} name="date" type="date" defaultValue={toInputDate(inv.date)} required />
                  <Select label={t("Invoice type")} name="kind" defaultValue={inv.kind} options={[{ value: "TAXED", label: t("Taxed (with VAT, sent to ETA)") }, { value: "NON_TAXED", label: t("Non-taxed (NT, no VAT)") }]} />
                  <Field label={t("Invoice number")} name="number" defaultValue={isDraftNumber(inv.number) ? "" : inv.number} dir="ltr" hint={t("Leave empty to number it when it is posted")} />
                  {inv.deliveryNote ? (
                    <Field label={t("Delivery note no.")} name="deliveryNoteNo" defaultValue={inv.deliveryNote.number} dir="ltr" readOnly className="opacity-70" hint={t("Filled in from the delivery note.")} />
                  ) : (
                    <Field label={t("Delivery note no.")} name="deliveryNoteNo" defaultValue={inv.deliveryNoteNo ?? ""} dir="ltr" />
                  )}
                  <Field label={t("Supply date")} name="supplyDate" type="date" defaultValue={toInputDate(inv.supplyDate)} hint={t("Sent with the e-invoice; leave empty to leave it out.")} />
                  <Field label={t("Customer PO no.")} name="customerPoNo" defaultValue={inv.customerPoNo ?? ""} dir="ltr" maxLength={PO_NO_MAX} hint={t("The customer's purchase order number. Printed on the invoice and sent with the e-invoice; leave empty to leave it out.")} />
                  <Field label={t("Sales order no.")} name="salesOrderNo" defaultValue={inv.salesOrderNo ?? ""} dir="ltr" maxLength={PO_NO_MAX} hint={t("Our sales order number. Printed on the invoice and sent with the e-invoice; leave empty to leave it out.")} />
                  {taxed && (
                    <>
                      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="wht" defaultChecked={inv.whtRate.gt(0)} /> {t("Customer deducts 1% withholding tax (WHT, خصم الضريبة)")}</label>
                    </>
                  )}
                  <TextArea label={t("Notes (printed on the invoice)")} name="notes" defaultValue={inv.notes ?? ""} />
                  <Submit variant="secondary">{t("Save")}</Submit>
                </ActionForm>
                <form action={deleteDraft.bind(null, inv.id)} className="mt-4 border-t border-slate-100 pt-4">
                  <button className="text-sm text-red-600 hover:underline">{t("Delete this draft")}</button>
                </form>
              </Card>
            </>
          ) : (
            <>
              {taxed && inv.status === "POSTED" && !etaDone && (
                <NextStep title={<span className="flex items-center justify-between gap-2">{t("Next: send it to the tax authority")} <EtaBadge status={inv.etaStatus} /></span>}>
                  <div className="space-y-3 text-sm">
                    {inv.etaUuid && inv.etaLongId && (
                      <p>
                        <a href={shareUrl(inv.etaUuid, inv.etaLongId)} target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline">{t("Open on the ETA portal")}</a>
                        {inv.etaStatus === "VALID" && (
                          <a href={`/eta-pdf/invoice/${inv.id}`} target="_blank" rel="noreferrer" className="ms-4 font-medium text-brand-700 hover:underline">{t("E-invoice PDF")}</a>
                        )}
                        <span className="block text-xs text-slate-500">{t("Sent {when}", { when: inv.etaSentAt?.toLocaleString(t.lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { timeZone: "Africa/Cairo", dateStyle: "medium", timeStyle: "short" }) ?? "" })}</span>
                      </p>
                    )}
                    {inv.etaError && <p className="whitespace-pre-line rounded-lg bg-red-50 p-3 text-red-800">{t.message(inv.etaError)}</p>}
                    {etaMissing.length > 0 && (
                      <details className="rounded-lg bg-amber-50 p-3 text-amber-900">
                        <summary className="cursor-pointer font-medium">{t("Not ready to send: {n} things to fill in first", { n: etaMissing.length })}</summary>
                        <ul className="mt-2 list-disc ps-5">{etaMissing.map((m) => <li key={m}>{t.message(m)}</li>)}</ul>
                        {isAdmin && <a href="/settings/eta" className="mt-2 inline-block font-medium text-brand-700 hover:underline">{t("Open e-invoice settings")}</a>}
                      </details>
                    )}
                    {inv.status === "POSTED" && ["NOT_SENT", "REJECTED", "INVALID"].includes(inv.etaStatus) && (
                      <ActionForm action={saveEtaDetails.bind(null, inv.id)}>
                        <div className="grid gap-2 sm:grid-cols-2">
                          <Field label={t("Supply date")} name="supplyDate" type="date" defaultValue={toInputDate(inv.supplyDate)} />
                          <Field label={t("Customer PO no.")} name="customerPoNo" defaultValue={inv.customerPoNo ?? ""} dir="ltr" maxLength={PO_NO_MAX} />
                          <Field label={t("Sales order no.")} name="salesOrderNo" defaultValue={inv.salesOrderNo ?? ""} dir="ltr" maxLength={PO_NO_MAX} />
                        </div>
                        <p className="mt-1 text-xs text-slate-500">{t("All are sent with the e-invoice; leave empty to leave them out.")}</p>
                        <div className="mt-2"><Submit variant="secondary">{t("Save")}</Submit></div>
                      </ActionForm>
                    )}
                    {inv.status === "POSTED" && etaMissing.length === 0 && ["NOT_SENT", "REJECTED", "INVALID"].includes(inv.etaStatus) && (
                      <EtaSend kind="invoice" id={inv.id} number={inv.number} again={inv.etaStatus !== "NOT_SENT"} mode={signingMode((await etaSettings()).documentVersion)} oldDate={inv.date < today() ? { date: t.date(inv.date), today: t.date(today()) } : undefined} />
                    )}
                    {inv.etaUuid && ["SUBMITTED", "VALID", "INVALID"].includes(inv.etaStatus) && (
                      <ActionForm action={checkEta.bind(null, inv.id)}>
                        <Submit variant="secondary">{t("Check status")}</Submit>
                      </ActionForm>
                    )}
                  </div>
                </NextStep>
              )}
              {taxed && (etaDone || (inv.status !== "POSTED" && inv.etaUuid)) && (
                <Card title={t("E-invoice (tax authority)")} actions={<EtaBadge status={inv.etaStatus} />}>
                  <div className="space-y-3 text-sm">
                    {inv.etaUuid && inv.etaLongId && (
                      <p>
                        <a href={shareUrl(inv.etaUuid, inv.etaLongId)} target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline">{t("Open on the ETA portal")}</a>
                        {inv.etaStatus === "VALID" && (
                          <a href={`/eta-pdf/invoice/${inv.id}`} target="_blank" rel="noreferrer" className="ms-4 font-medium text-brand-700 hover:underline">{t("E-invoice PDF")}</a>
                        )}
                        <span className="block text-xs text-slate-500">{t("Sent {when}", { when: inv.etaSentAt?.toLocaleString(t.lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { timeZone: "Africa/Cairo", dateStyle: "medium", timeStyle: "short" }) ?? "" })}</span>
                      </p>
                    )}
                    {inv.etaError && <p className="whitespace-pre-line rounded-lg bg-red-50 p-3 text-red-800">{t.message(inv.etaError)}</p>}
                    {etaMissing.length > 0 && (
                      <details className="rounded-lg bg-amber-50 p-3 text-amber-900">
                        <summary className="cursor-pointer font-medium">{t("Not ready to send: {n} things to fill in first", { n: etaMissing.length })}</summary>
                        <ul className="mt-2 list-disc ps-5">{etaMissing.map((m) => <li key={m}>{t.message(m)}</li>)}</ul>
                        {isAdmin && <a href="/settings/eta" className="mt-2 inline-block font-medium text-brand-700 hover:underline">{t("Open e-invoice settings")}</a>}
                      </details>
                    )}
                    {inv.status === "POSTED" && ["NOT_SENT", "REJECTED", "INVALID"].includes(inv.etaStatus) && (
                      <ActionForm action={saveEtaDetails.bind(null, inv.id)}>
                        <div className="grid gap-2 sm:grid-cols-2">
                          <Field label={t("Supply date")} name="supplyDate" type="date" defaultValue={toInputDate(inv.supplyDate)} />
                          <Field label={t("Customer PO no.")} name="customerPoNo" defaultValue={inv.customerPoNo ?? ""} dir="ltr" maxLength={PO_NO_MAX} />
                          <Field label={t("Sales order no.")} name="salesOrderNo" defaultValue={inv.salesOrderNo ?? ""} dir="ltr" maxLength={PO_NO_MAX} />
                        </div>
                        <p className="mt-1 text-xs text-slate-500">{t("All are sent with the e-invoice; leave empty to leave them out.")}</p>
                        <div className="mt-2"><Submit variant="secondary">{t("Save")}</Submit></div>
                      </ActionForm>
                    )}
                    {inv.status === "POSTED" && etaMissing.length === 0 && ["NOT_SENT", "REJECTED", "INVALID"].includes(inv.etaStatus) && (
                      <EtaSend kind="invoice" id={inv.id} number={inv.number} again={inv.etaStatus !== "NOT_SENT"} mode={signingMode((await etaSettings()).documentVersion)} oldDate={inv.date < today() ? { date: t.date(inv.date), today: t.date(today()) } : undefined} />
                    )}
                    {inv.etaUuid && ["SUBMITTED", "VALID", "INVALID"].includes(inv.etaStatus) && (
                      <ActionForm action={checkEta.bind(null, inv.id)}>
                        <Submit variant="secondary">{t("Check status")}</Submit>
                      </ActionForm>
                    )}
                  </div>
                </Card>
              )}
              {bill && (taxed ? etaDone : true) && bill.outstanding.gt(0) ? (
                <NextStep title={t("Next: receive the payment")}>
                  <dl className="space-y-2 text-sm">
                    <div className="flex justify-between"><dt className="text-slate-500">{t("Due")}</dt><dd className={late > 0 ? "font-medium text-amber-700" : ""}>{t.date(bill.dueDate)}{late > 0 && ` · ${t("{n} days late", { n: late })}`}</dd></div>
                    {credited.gt(0) && <div className="flex justify-between"><dt className="text-slate-500">{t("Credited")}</dt><dd className="num">{money(Decimal.min(credited, bill.paid))}</dd></div>}
                    <div className="flex justify-between"><dt className="text-slate-500">{t("Paid")}</dt><dd className="num">{money(Decimal.max(bill.paid.minus(credited), 0))}</dd></div>
                    <div className="flex justify-between border-t border-slate-100 pt-2 font-semibold"><dt>{t("Still owed")}</dt><dd className="num">{bill.outstanding.gt(0) ? money(bill.outstanding) : t("Paid in full")}</dd></div>
                  </dl>
                  <div className="mt-4"><ButtonLink href={`/customers/${inv.customerId}`}>{t("Receive payment")}</ButtonLink></div>
                </NextStep>
              ) : (
                bill && (
                  <Card title={t("Payment")} actions={bill.outstanding.gt(0) && <RowLink href={`/customers/${inv.customerId}`}>{t("Receive")}</RowLink>}>
                  <dl className="space-y-2 text-sm">
                    <div className="flex justify-between"><dt className="text-slate-500">{t("Due")}</dt><dd className={late > 0 ? "font-medium text-amber-700" : ""}>{t.date(bill.dueDate)}{late > 0 && ` · ${t("{n} days late", { n: late })}`}</dd></div>
                    {credited.gt(0) && <div className="flex justify-between"><dt className="text-slate-500">{t("Credited")}</dt><dd className="num">{money(Decimal.min(credited, bill.paid))}</dd></div>}
                    <div className="flex justify-between"><dt className="text-slate-500">{t("Paid")}</dt><dd className="num">{money(Decimal.max(bill.paid.minus(credited), 0))}</dd></div>
                    <div className="flex justify-between border-t border-slate-100 pt-2 font-semibold"><dt>{t("Still owed")}</dt><dd className="num">{bill.outstanding.gt(0) ? money(bill.outstanding) : t("Paid in full")}</dd></div>
                  </dl>
                  </Card>
                )
              )}
              {inv.status === "POSTED" && (
                <Card title={t("Profit on this invoice")}>
                  <dl className="space-y-2 text-sm">
                    <div className="flex justify-between"><dt className="text-slate-500">{t("Sales (before VAT)")}</dt><dd className="num">{money(totals.net)}</dd></div>
                    <div className="flex justify-between"><dt className="text-slate-500">{t("Landed cost of goods")}</dt><dd className="num">{money(cost)}</dd></div>
                    <div className="flex justify-between border-t border-slate-100 pt-2 font-semibold">
                      <dt>{t("Gross margin")}</dt>
                      <dd className="num">{money(margin)} · {totals.net.isZero() ? "" : pct(margin.div(totals.net).times(100))}</dd>
                    </div>
                  </dl>
                </Card>
              )}
              <InvoiceCreditNotes invoice={inv} />
              {inv.notes && <Card title={t("Notes")}><p className="whitespace-pre-line text-sm text-slate-700">{inv.notes}</p></Card>}
              {inv.status === "POSTED" && (
                <Card title={t("Cancel invoice")}>
                  <ActionForm action={cancelInvoice.bind(null, inv.id)}>
                    <p className="text-sm text-slate-600">{t("Puts the stock back into the same batches. The invoice number stays used.")}{inv.etaUuid && ["SUBMITTED", "VALID"].includes(inv.etaStatus) && ` ${t("It is also cancelled at the tax authority.")}`}</p>
                    {inv.etaUuid && ["SUBMITTED", "VALID"].includes(inv.etaStatus) && <TextArea label={t("Reason (sent to the tax authority)")} name="reason" required />}
                    <Submit variant="danger" confirm={t("Cancel {number}? This can't be undone.", { number: inv.number })}>{t("Cancel invoice")}</Submit>
                  </ActionForm>
                </Card>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
