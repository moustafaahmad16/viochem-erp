import Decimal from "decimal.js";
import { productOption } from "@/lib/pick";
import { notFound } from "next/navigation";
import { ActionForm, Field, Select, Submit, TextArea } from "@/components/forms";
import { Badge, ButtonLink, Card, PageHeader, RowLink, Table } from "@/components/ui";
import { invoiceTotals } from "@/lib/costing";
import { toInputDate, today } from "@/lib/dates";
import { db } from "@/lib/db";
import { money, pct, qty } from "@/lib/format";
import { isExpired } from "@/lib/services/quotes";
import { getT } from "@/i18n/server";
import { createDeliveryNote } from "../../delivery-notes/actions";
import { DeliveryNoteStatusBadge } from "../../delivery-notes/status";
import { addLine, confirmQuote, declineQuote, deleteQuote, editQuote, removeLine, reopenQuote, toInvoice, updateLine, updateQuote } from "../actions";
import { currentUser } from "@/lib/auth";
import { availability, NOTHING, shortages } from "@/lib/services/reservations";
import { LineInput, LineSave } from "@/components/line-edit";
import { InvoiceNumber } from "../../invoices/status";
import { QuoteStatusBadge } from "../status";
import { QuoteLineForm } from "./line-form";
import { MovementsButton } from "@/components/movements-button";
import { priceHints } from "@/lib/services/price-history";
import { customerAccounts } from "@/lib/services/accounts";
import { MoreOptions, NextStep, Option, Steps } from "@/components/steps";
import { noteNumber } from "@/lib/delivery-number";
import { RemoveIconButton } from "@/components/line-buttons";
import { userCan } from "@/lib/permissions";
import { CustomerPicker } from "@/app/(app)/customers/picker";

export async function generateMetadata({ params }: PageProps<"/quotes/[id]">) {
  const q = await db.quote.findUnique({ where: { id: Number((await params).id) || 0 } });
  return { title: q?.number ?? (await getT())("Quotation") };
}

export default async function QuotePage({ params }: PageProps<"/quotes/[id]">) {
  const t = await getT();
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const q = await db.quote.findUnique({
    where: { id },
    include: { customer: true, invoice: true, request: true, deliveryNotes: { include: { invoice: true }, orderBy: { id: "asc" } }, lines: { include: { item: true }, orderBy: { id: "asc" } } },
  });
  if (!q) notFound();
  const isOpen = q.status === "OPEN";
  const isConfirmed = q.status === "CONFIRMED";
  const taxed = q.kind === "TAXED";
  const cost = (a: { avgCost: Decimal | null }) => (a.avgCost ? t("avg cost EGP {cost}", { cost: money(a.avgCost) }) : t("no cost yet"));
  const live = isOpen || isConfirmed;
  const expired = isExpired(q);
  const totals = invoiceTotals(q.lines, q.vatRate.toString());

  const [items, customers, free, short, user] = await Promise.all([
    isOpen ? db.item.findMany({ where: { active: true }, orderBy: { name: "asc" } }) : [],
    isOpen ? db.customer.findMany({ orderBy: { name: "asc" } }) : [],
    isOpen ? availability(undefined, { quoteId: q.id }) : new Map(),
    isOpen ? shortages(q.lines, { quoteId: q.id }) : [],
    currentUser(),
  ]);
  const anyway = userCan(user, "post-anyway");

  // Where the sale has got to: quotation, confirmed, delivery note, invoice, paid.
  const invoice = q.invoice ?? q.deliveryNotes.find((d) => d.invoice && d.status === "INVOICED")?.invoice ?? null;
  const openNote = q.deliveryNotes.find((d) => d.status === "OPEN" || d.status === "DRAFT");
  const bill = invoice?.status === "POSTED" ? (await customerAccounts({ id: invoice.customerId }))[0]?.bills.find((b) => b.key === `inv:${invoice.id}`) : undefined;
  const paid = !!bill && bill.outstanding.lte(0);
  const step = isOpen ? 0 : isConfirmed ? 1 : q.status === "ACCEPTED" ? (!invoice ? 2 : paid ? 5 : 3) : -1;
  const shortBox = (name: string) =>
    short.length > 0 && (
      <div className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
        {short.map((w) => <p key={w}>{t.message(w)}</p>)}
        {anyway ? (
          <label className="mt-2 flex items-center gap-2 font-medium"><input type="checkbox" name={name} /> {t("Confirm anyway")}</label>
        ) : (
          <p className="mt-1">{t("Only an admin can confirm it.")}</p>
        )}
      </div>
    );
  const hints = isOpen ? await priceHints(items.map((i) => i.id), q.customerId) : new Map();

  return (
    <>
      <PageHeader
        title={<span className="flex items-center gap-3">{q.number} <QuoteStatusBadge status={q.status} validUntil={q.validUntil} />{!taxed && <Badge color="gray">{t("Non-taxed")}</Badge>}</span>}
        subtitle={
          <>
            <RowLink href={`/customers/${q.customerId}`}>{q.customer.name}</RowLink> · {t.date(q.date)}
            {q.validUntil && ` · ${t("Valid until {date}", { date: t.date(q.validUntil) })}`}
            {q.request && <> · {t("From request")} <RowLink href={`/requests/${q.request.id}`}>{q.request.number}</RowLink></>}
          </>
        }
        back={{ href: "/quotes", label: t("Quotations") }}
        actions={q.lines.length > 0 && <ButtonLink href={`/print/quotes/${q.id}`} variant="secondary">{t("Print")}</ButtonLink>}
      />

      {step >= 0 && <Steps steps={[t("Quotation"), t("Confirmed"), t("Delivery note"), t("Invoice"), t("Paid in full")]} current={step} />}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card padded={false}>
            <Table
              head={<tr><th>{t("Product")}</th><th className="num">{t("Qty")}</th><th className="num">{t("Price")}</th><th className="num">{t("Amount")}</th><th /></tr>}
              empty={t("No products on this quotation yet.")}
              footer={
                q.lines.length > 0 && (
                  <>
                    <tr className="font-normal"><td colSpan={3}>{t("Subtotal")}</td><td className="num">{money(totals.net)}</td><td /></tr>
                    {taxed && <tr className="font-normal"><td colSpan={3}>{t("VAT {rate}%", { rate: q.vatRate.toString() })}</td><td className="num">{money(totals.vat)}</td><td /></tr>}
                    <tr><td colSpan={3}>{t("Total (EGP)")}</td><td className="num">{money(totals.total)}</td><td /></tr>
                  </>
                )
              }
            >
              {q.lines.map((l) => {
                const a = free.get(l.itemId) ?? NOTHING;
                return (
                  <tr key={l.id}>
                    <td>
                      <div className="flex flex-wrap items-baseline gap-x-3">
                        <RowLink href={`/products/${l.itemId}`}>{l.item.name}</RowLink>
                        {isOpen && <MovementsButton itemId={l.itemId} className="text-xs" />}
                      </div>
                      {isOpen && <div className="text-xs text-slate-500">{t("{onHand} {unit} in stock · {reserved} reserved · {free} free", { onHand: qty(a.onHand), reserved: qty(a.reserved), free: qty(a.free), unit: t(l.item.unit) })}</div>}
                      {isOpen && (
                        <div className="text-xs text-slate-500">
                          {cost(a)}
                          {a.avgCost && !new Decimal(l.unitPrice.toString()).isZero() && (() => {
                            const m = new Decimal(l.unitPrice.toString()).minus(a.avgCost).div(l.unitPrice.toString()).times(100);
                            return <span className={m.lt(0) ? "font-medium text-red-700" : ""}> · {t("margin {pct}", { pct: pct(m) })}</span>;
                          })()}
                        </div>
                      )}
                    </td>
                    {isOpen ? (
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
                    <td className="num">{money(new Decimal(l.qty.toString()).times(l.unitPrice.toString()))}</td>
                    <td className="whitespace-nowrap text-end">
                      {isOpen && (
                        <div className="flex items-start justify-end gap-1">
                          <LineSave id={`line-${l.id}`} action={updateLine.bind(null, q.id, l.id)} />
                          <form action={removeLine.bind(null, q.id, l.id)}>
                            <RemoveIconButton label={t("Remove")} />
                          </form>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </Table>
            {isOpen && (
              <div className="border-t border-slate-100 p-4">
                <QuoteLineForm action={addLine.bind(null, q.id)} customer={q.customer.name} items={items.map((i) => {
                    const a = free.get(i.id) ?? NOTHING;
                    return { id: i.id, option: productOption(i, `${t("{onHand} {unit} in stock · {reserved} reserved · {free} free", { onHand: qty(a.onHand), reserved: qty(a.reserved), free: qty(a.free), unit: t(i.unit) })} · ${cost(a)}`), unit: i.unit, avgCost: a.avgCost ? a.avgCost.toString() : null, hint: hints.get(i.id) };
                  })} />
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          {isOpen && q.lines.length === 0 && (
            <NextStep title={t("Next: add the products")}>
              <p className="text-sm text-slate-600">{t("Choose each product with its quantity and price under the list.")}</p>
            </NextStep>
          )}
          {isOpen && q.lines.length > 0 && (
            <NextStep title={t("Next: confirm with the customer")}>
              <ActionForm action={confirmQuote.bind(null, q.id)}>
                <p className="text-sm text-slate-600">{t("When the customer agrees, confirm it. Its products are then reserved for this customer until the valid-until date, but stay in stock until invoiced.")}</p>
                {shortBox("short")}
                <Submit>{t("Confirm and reserve")}</Submit>
              </ActionForm>
            </NextStep>
          )}
          {isConfirmed && (
            <NextStep title={t("Next: make the delivery note")}>
              <ActionForm action={createDeliveryNote.bind(null, q.id)}>
                <p className="text-sm text-slate-600">
                  {expired
                    ? t("The valid-until date has passed, so these products are no longer reserved.")
                    : q.validUntil
                      ? t("These products are reserved for {customer} until {date}.", { customer: q.customer.name, date: t.date(q.validUntil) })
                      : t("These products are reserved for {customer}.", { customer: q.customer.name })}{" "}
                  {t("When the goods go out, make the delivery note (إذن تسليم). The invoice is then made from it and carries its number.")}
                </p>
                <Field label={t("Delivery date")} name="date" type="date" defaultValue={toInputDate(today())} required />
                {expired && <p className="text-sm text-amber-800">{t("This quotation has expired. Check the prices are still right.")}</p>}
                <Submit confirm={t("Make the delivery note for {number}?", { number: q.number })}>{t("Make delivery note")}</Submit>
              </ActionForm>
            </NextStep>
          )}
          {step === 2 && openNote?.status === "DRAFT" && (
            <NextStep title={t("Next: confirm the delivery note")}>
              <p className="mb-3 text-sm text-slate-600">{t("The delivery note is a draft. Open it, check it, and confirm it with the number on your paper delivery note.")}</p>
              <ButtonLink href={`/delivery-notes/${openNote.id}`}>{t("Open the draft delivery note")}</ButtonLink>
            </NextStep>
          )}
          {step === 2 && openNote?.status === "OPEN" && (
            <NextStep title={t("Next: make the invoice")}>
              <p className="mb-3 text-sm text-slate-600">{t("The goods went out on delivery note {number}. Make the invoice from it.", { number: openNote.number })}</p>
              <ButtonLink href={`/delivery-notes/${openNote.id}`}>{t("Open delivery note {number}", { number: openNote.number })}</ButtonLink>
            </NextStep>
          )}
          {step === 3 && invoice && (
            <NextStep title={invoice.status === "DRAFT" ? t("Next: post the invoice") : t("Next: receive the payment")}>
              <p className="mb-3 text-sm text-slate-600">
                {invoice.status === "DRAFT"
                  ? t("The invoice is still a draft. Check it and post it.")
                  : bill
                    ? t("{customer} still owes EGP {amount} on this invoice.", { customer: q.customer.name, amount: money(bill.outstanding) })
                    : ""}
              </p>
              <ButtonLink href={`/invoices/${invoice.id}`}>{t("Open the invoice")}</ButtonLink>
            </NextStep>
          )}
          {step === 5 && invoice && (
            <Card title={t("Done")}>
              <p className="text-sm text-slate-600">
                {t("Invoiced and paid in full:")} <RowLink href={`/invoices/${invoice.id}`}><InvoiceNumber number={invoice.number} /></RowLink>
              </p>
            </Card>
          )}
          {live && (
            <MoreOptions label={t("Other options")}>
              {isOpen && q.lines.length > 0 && (
                <Option title={t("Make the delivery note now")}>
                  <ActionForm action={createDeliveryNote.bind(null, q.id)}>
                    <p className="text-sm text-slate-600">{t("When the customer accepts, make the delivery note (إذن تسليم) for the goods going out. The invoice is then made from it and carries its number.")}</p>
                    <Field label={t("Delivery date")} name="date" type="date" defaultValue={toInputDate(today())} required />
                    {short.length > 0 && (anyway ? (
                      <label className="flex items-center gap-2 text-sm font-medium text-red-800"><input type="checkbox" name="short" /> {t("Some products are short (see above). Make it anyway")}</label>
                    ) : (
                      <p className="text-sm text-red-800">{t("Some products are short (see above). Only an admin can go ahead.")}</p>
                    ))}
                    {expired && <p className="text-sm text-amber-800">{t("This quotation has expired. Check the prices are still right.")}</p>}
                    <Submit variant="secondary" confirm={t("Make the delivery note for {number}?", { number: q.number })}>{t("Make delivery note")}</Submit>
                  </ActionForm>
                </Option>
              )}
              {isConfirmed && (
                <Option title={t("Change the quotation")}>
                  <ActionForm action={editQuote.bind(null, q.id)}>
                    <p className="text-sm text-slate-600">{t("Editing releases the reservation until you confirm again.")}</p>
                    <Submit variant="secondary">{t("Edit quotation")}</Submit>
                  </ActionForm>
                </Option>
              )}
              <Option title={t("Invoice without a delivery note")}>
                <ActionForm action={toInvoice.bind(null, q.id)}>
                  <p className="text-sm text-slate-600">{t("Makes a draft invoice dated today with these products and prices. You can still change the quantities and prices before posting it.")}</p>
                  <Select label={t("Invoice type")} name="kind" defaultValue={q.kind} options={[{ value: "TAXED", label: t("Taxed (with VAT, sent to ETA)") }, { value: "NON_TAXED", label: t("Non-taxed (NT, no VAT)") }]} />
                  {expired && <p className="text-sm text-amber-800">{t("This quotation has expired. Check the prices are still right.")}</p>}
                  <Submit variant="secondary" confirm={t("Turn {number} into an invoice?", { number: q.number })}>{t("Turn into invoice")}</Submit>
                </ActionForm>
              </Option>
              {isOpen && (
                <Option title={t("Details")}>
                  <ActionForm action={updateQuote.bind(null, q.id)}>
                    <CustomerPicker customers={customers} defaultValue={q.customerId} />
                    <Field label={t("Quotation date")} name="date" type="date" defaultValue={toInputDate(q.date)} required />
                    <Field label={t("Valid until")} name="validUntil" type="date" defaultValue={toInputDate(q.validUntil)} />
                    <Select label={t("Quotation type")} name="kind" defaultValue={q.kind} options={[{ value: "TAXED", label: t("Taxed (adds 14% VAT)") }, { value: "NON_TAXED", label: t("Non-taxed (no VAT)") }]} />
                    <TextArea label={t("Notes (printed on the quotation)")} name="notes" defaultValue={q.notes ?? ""} />
                    <Submit variant="secondary">{t("Save")}</Submit>
                  </ActionForm>
                </Option>
              )}
              <Option title={t("Customer said no?")}>
                <div className="space-y-4">
                  <ActionForm action={declineQuote.bind(null, q.id)}>
                    <p className="text-sm text-slate-600">{isConfirmed ? t("Keep it on record as declined and release the reserved stock. You can reopen it later.") : t("Keep it on record as declined. You can reopen it later.")}</p>
                    <Submit variant="secondary">{t("Mark as declined")}</Submit>
                  </ActionForm>
                  {isOpen && (
                    <ActionForm action={deleteQuote.bind(null, q.id)} className="border-t border-slate-100 pt-4">
                      <Submit variant="danger" confirm={t("Delete {number}? This can't be undone.", { number: q.number })}>{t("Delete this quotation")}</Submit>
                    </ActionForm>
                  )}
                </div>
              </Option>
            </MoreOptions>
          )}
          {q.deliveryNotes.length > 0 && (
            <Card title={t("Delivery notes")}>
              <ul className="space-y-1 text-sm">
                {q.deliveryNotes.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-2">
                    <span><RowLink href={`/delivery-notes/${d.id}`}>{noteNumber(d.number, t)}</RowLink> · {t.date(d.date)}</span>
                    <DeliveryNoteStatusBadge status={d.status} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {q.status === "ACCEPTED" && q.invoice && step !== 5 && (
            <Card title={t("Invoice")}>
              <p className="text-sm text-slate-600">
                {t("Turned into invoice")} <RowLink href={`/invoices/${q.invoice.id}`}><InvoiceNumber number={q.invoice.number} /></RowLink>
              </p>
            </Card>
          )}
          {q.status === "DECLINED" && (
            <Card title={t("Declined")}>
              <ActionForm action={reopenQuote.bind(null, q.id)}>
                <p className="text-sm text-slate-600">{t("The customer turned this down. Reopen it to change it or turn it into an invoice.")}</p>
                <Submit variant="secondary">{t("Reopen")}</Submit>
              </ActionForm>
            </Card>
          )}
          {!isOpen && q.notes && <Card title={t("Notes")}><p className="whitespace-pre-line text-sm text-slate-700">{q.notes}</p></Card>}
        </div>
      </div>
    </>
  );
}
