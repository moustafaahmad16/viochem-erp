import { notFound } from "next/navigation";
import { ActionForm, Field, Select, Submit, TextArea } from "@/components/forms";
import { Badge, ButtonLink, Card, PageHeader, RowLink, Table } from "@/components/ui";
import { LineInput, LineSave } from "@/components/line-edit";
import { toInputDate } from "@/lib/dates";
import { db } from "@/lib/db";
import { qty } from "@/lib/format";
import { getT } from "@/i18n/server";
import { InvoiceNumber } from "../../invoices/status";
import { cancelDeliveryNote, removeLine, toInvoice, updateDeliveryNote, updateLine } from "../actions";
import { DeliveryNoteStatusBadge } from "../status";
import { RemoveIconButton } from "@/components/line-buttons";
import { noteNumber } from "@/lib/delivery-number";
import { ConfirmNoteButton } from "../confirm-button";

export async function generateMetadata({ params }: PageProps<"/delivery-notes/[id]">) {
  const n = await db.deliveryNote.findUnique({ where: { id: Number((await params).id) || 0 } });
  const t = await getT();
  return { title: n ? noteNumber(n.number, t) : t("Delivery note") };
}

export default async function DeliveryNotePage({ params }: PageProps<"/delivery-notes/[id]">) {
  const t = await getT();
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const n = await db.deliveryNote.findUnique({
    where: { id },
    include: { customer: true, quote: true, invoice: true, lines: { include: { item: true }, orderBy: { id: "asc" } } },
  });
  if (!n) notFound();
  const isOpen = n.status === "OPEN";
  const isDraft = n.status === "DRAFT";
  // A draft and a confirmed note not yet invoiced can both still change.
  const editable = isDraft || isOpen;
  const quoteLines = new Map((await db.quoteLine.findMany({ where: { quoteId: n.quoteId } })).map((l) => [l.itemId, l]));

  return (
    <>
      <PageHeader
        title={<span className="flex items-center gap-3">{noteNumber(n.number, t)} <DeliveryNoteStatusBadge status={n.status} />{n.quote.kind === "NON_TAXED" && <Badge color="gray">{t("Non-taxed")}</Badge>}</span>}
        subtitle={
          <>
            <RowLink href={`/customers/${n.customerId}`}>{n.customer.name}</RowLink> · {t.date(n.date)} · {t("From quotation")} <RowLink href={`/quotes/${n.quoteId}`}>{n.quote.number}</RowLink>
            {n.invoice && <> · {t("Invoice")} <RowLink href={`/invoices/${n.invoice.id}`}><InvoiceNumber number={n.invoice.number} /></RowLink></>}
          </>
        }
        back={{ href: "/delivery-notes", label: t("Delivery notes") }}
        actions={!isDraft && <ButtonLink href={`/print/delivery-notes/${n.id}`} variant="secondary">{t("Print")}</ButtonLink>}
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card padded={false}>
            <Table head={<tr><th>{t("Product")}</th><th className="num">{t("Qty delivered")}</th><th className="num">{t("On the quotation")}</th><th /></tr>}>
              {n.lines.map((l) => {
                const quoted = quoteLines.get(l.itemId);
                return (
                  <tr key={l.id}>
                    <td>
                      <RowLink href={`/products/${l.itemId}`}>{l.item.name}</RowLink>
                      {l.item.casNumber && <div className="text-xs text-slate-500" dir="ltr">CAS {l.item.casNumber}</div>}
                    </td>
                    <td className="num whitespace-nowrap">
                      {editable ? <><LineInput form={`line-${l.id}`} name="qty" defaultValue={l.qty.toString()} label={t("Qty")} /> {t(l.item.unit)}</> : <>{qty(l.qty)} {t(l.item.unit)}</>}
                    </td>
                    <td className="num text-slate-500">{quoted ? `${qty(quoted.qty)} ${t(l.item.unit)}` : ""}</td>
                    <td className="whitespace-nowrap text-end">
                      {editable && (
                        <div className="flex items-start justify-end gap-1">
                          <LineSave id={`line-${l.id}`} action={updateLine.bind(null, n.id, l.id)} />
                          {n.lines.length > 1 && (
                            <form action={removeLine.bind(null, n.id, l.id)}>
                              <RemoveIconButton label={t("Remove")} />
                            </form>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </Table>
            {editable && <p className="border-t border-slate-100 px-4 py-3 text-xs text-slate-500">{t("If less went out than was quoted, change the quantity here. The invoice uses these quantities at the quotation's prices.")}</p>}
          </Card>
        </div>

        <div className="space-y-6">
          {isDraft && (
            <Card title={t("Next: confirm the delivery note")}>
              <p className="mb-3 text-sm text-slate-600">{t("This is a draft. Check the products and details, then confirm it with the number on your paper delivery note. It can be invoiced once confirmed.")}</p>
              <ConfirmNoteButton id={n.id} />
            </Card>
          )}
          {isOpen && (
            <Card title={t("Turn into invoice")}>
              <ActionForm action={toInvoice.bind(null, n.id)}>
                <p className="text-sm text-slate-600">{t("Makes a draft invoice with these products and quantities at the quotation's prices, with this delivery note's number filled in.")}</p>
                <Select label={t("Invoice type")} name="kind" defaultValue={n.quote.kind} options={[{ value: "TAXED", label: t("Taxed (with VAT, sent to ETA)") }, { value: "NON_TAXED", label: t("Non-taxed (NT, no VAT)") }]} />
                <Submit confirm={t("Make the invoice for {number}?", { number: n.number })}>{t("Turn into invoice")}</Submit>
              </ActionForm>
            </Card>
          )}
          {n.status === "INVOICED" && n.invoice && (
            <Card title={t("Invoice")}>
              <p className="text-sm text-slate-600">
                {t("Invoiced on")} <RowLink href={`/invoices/${n.invoice.id}`}><InvoiceNumber number={n.invoice.number} /></RowLink>
              </p>
            </Card>
          )}
          {editable ? (
            <Card title={t("Details")}>
              <ActionForm action={updateDeliveryNote.bind(null, n.id)}>
                {isOpen && <Field label={t("Delivery note number")} name="number" dir="ltr" defaultValue={n.number} required hint={t("The serial printed on your delivery note book.")} />}
                <Field label={t("Delivery date")} name="date" type="date" defaultValue={toInputDate(n.date)} required />
                <TextArea label={t("Deliver to")} name="deliverTo" defaultValue={n.deliverTo ?? ""} hint={t("Left empty, the customer's address is printed.")} />
                <Field label={t("Driver or carrier")} name="carrier" defaultValue={n.carrier ?? ""} />
                <TextArea label={t("Notes (printed on the delivery note)")} name="notes" defaultValue={n.notes ?? ""} />
                <Submit variant="secondary">{t("Save")}</Submit>
              </ActionForm>
            </Card>
          ) : (
            (n.deliverTo || n.carrier || n.notes) && (
              <Card title={t("Details")}>
                <div className="space-y-2 text-sm text-slate-700">
                  {n.deliverTo && <p className="whitespace-pre-line"><span className="text-slate-500">{t("Deliver to")}:</span> {n.deliverTo}</p>}
                  {n.carrier && <p><span className="text-slate-500">{t("Driver or carrier")}:</span> {n.carrier}</p>}
                  {n.notes && <p className="whitespace-pre-line">{n.notes}</p>}
                </div>
              </Card>
            )
          )}
          {isDraft && (
            <Card title={t("Not going ahead?")}>
              <ActionForm action={cancelDeliveryNote.bind(null, n.id)}>
                <p className="text-sm text-slate-600">{t("Deleting the draft puts the quotation back to confirmed, so a new delivery note can be made from it.")}</p>
                <Submit variant="danger" confirm={t("Delete this draft delivery note?")}>{t("Delete draft")}</Submit>
              </ActionForm>
            </Card>
          )}
          {isOpen && (
            <Card title={t("Goods didn't go?")}>
              <ActionForm action={cancelDeliveryNote.bind(null, n.id)}>
                <p className="text-sm text-slate-600">{t("Cancelling keeps the note on record with its number, and puts the quotation back to confirmed so a new delivery note can be made.")}</p>
                <Submit variant="danger" confirm={t("Cancel {number}?", { number: n.number })}>{t("Cancel delivery note")}</Submit>
              </ActionForm>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
