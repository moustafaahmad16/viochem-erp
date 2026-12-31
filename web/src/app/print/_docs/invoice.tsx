import Decimal from "decimal.js";
import { productTag } from "@/lib/industry";
import { invoiceTotals } from "@/lib/costing";
import { formatDate } from "@/lib/dates";
import { db } from "@/lib/db";
import { publicName } from "@/lib/names";
import { customerAddress, money, qty } from "@/lib/format";
import type { PrintDoc } from "./registry";
import { Sheet } from "./sheet";

const load = (ids: number[]) =>
  db.invoice.findMany({
    where: { id: { in: ids }, status: { not: "DRAFT" } },
    include: { customer: true, lines: { include: { item: true }, orderBy: { id: "asc" } } },
  });
type Invoice = Awaited<ReturnType<typeof load>>[number];

/** Bilingual (English / Arabic) tax invoice. Drafts aren't printed. */
export async function invoiceDocs(ids: number[]): Promise<PrintDoc[]> {
  return (await load(ids)).map((inv) => ({ id: inv.id, name: `Invoice ${inv.number}`, node: <InvoiceSheet inv={inv} /> }));
}

function InvoiceSheet({ inv }: { inv: Invoice }) {
  const totals = invoiceTotals(inv.lines, inv.vatRate.toString(), inv.whtRate.toString());
  return (
    <Sheet>
      {inv.status === "CANCELLED" && <div className="mb-4 rounded border-2 border-red-600 py-2 text-center text-lg font-bold text-red-600">CANCELLED · ملغاة</div>}
      <header className="flex items-start justify-between border-b-2 border-brand-600 pb-5 shadow-[0_2px_0_0_var(--color-accent-500)]">
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="Viochem for Trading and Industry" className="h-16 w-auto" />
        </div>
        <div className="text-right">
          {/* A non-taxed invoice carries no VAT, so it isn't titled a tax invoice. */}
          <div className="text-xl font-semibold">{inv.kind === "TAXED" ? "Tax Invoice" : "Invoice"}</div>
          <div className="text-xl font-semibold" dir="rtl">{inv.kind === "TAXED" ? "فاتورة ضريبية" : "فاتورة"}</div>
        </div>
      </header>

      <section className="mt-6 grid grid-cols-2 gap-8">
        <div>
          <div className="text-xs uppercase text-slate-500">Bill to · العميل</div>
          <div className="mt-1 text-base font-semibold">{inv.customer.name}</div>
          {customerAddress(inv.customer) && <div className="whitespace-pre-line text-slate-600">{customerAddress(inv.customer)}</div>}
          {inv.customer.taxId && <div className="text-slate-600">Tax no. · رقم التسجيل الضريبي: {inv.customer.taxId}</div>}
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 self-start text-right">
          <dt className="text-slate-500">Invoice no. · رقم الفاتورة</dt>
          <dd className="font-semibold">{inv.number}</dd>
          <dt className="text-slate-500">Date · التاريخ</dt>
          <dd>{formatDate(inv.date)}</dd>
          {inv.deliveryNoteNo && (
            <>
              <dt className="text-slate-500">Delivery note · رقم الإذن</dt>
              <dd>{inv.deliveryNoteNo}</dd>
            </>
          )}
          {inv.customerPoNo && (
            <>
              <dt className="text-slate-500">Customer PO · رقم أمر التوريد</dt>
              <dd dir="ltr">{inv.customerPoNo}</dd>
            </>
          )}
          {inv.salesOrderNo && (
            <>
              <dt className="text-slate-500">Sales order · رقم أمر البيع</dt>
              <dd dir="ltr">{inv.salesOrderNo}</dd>
            </>
          )}
          {inv.supplyDate && (
            <>
              <dt className="text-slate-500">Supply date · تاريخ التوريد</dt>
              <dd>{formatDate(inv.supplyDate)}</dd>
            </>
          )}
          {inv.dueDate && (
            <>
              <dt className="text-slate-500">Due · تاريخ الاستحقاق</dt>
              <dd>{formatDate(inv.dueDate)}</dd>
            </>
          )}
        </dl>
      </section>

      <table className="mt-8 w-full">
        <thead>
          <tr className="border-b border-slate-300 text-left text-xs text-slate-500 [&>th]:pb-2">
            <th>Product · الصنف</th>
            <th className="text-right">Qty · الكمية</th>
            <th className="text-right">Price · السعر</th>
            <th className="text-right">Amount · القيمة</th>
          </tr>
        </thead>
        <tbody>
          {inv.lines.map((l) => (
            <tr key={l.id} className="border-b border-slate-100 [&>td]:py-2.5">
              <td>
                <div className="font-medium">{publicName(l.item)}</div>
                {productTag(l.item) && <div className="text-xs text-slate-500" dir="ltr">{productTag(l.item)}</div>}
              </td>
              <td className="num">{qty(l.qty)} {l.item.unit}</td>
              <td className="num">{money(l.unitPrice)}</td>
              <td className="num">{money(new Decimal(l.qty.toString()).times(l.unitPrice.toString()))}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mt-6 ml-auto w-72 space-y-1">
        {inv.kind === "TAXED" && (
          <>
            <div className="flex justify-between"><span className="text-slate-500">Subtotal · الإجمالي قبل الضريبة</span><span className="num">{money(totals.net)}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">VAT {inv.vatRate.toString()}% · ضريبة القيمة المضافة</span><span className="num">{money(totals.vat)}</span></div>
          </>
        )}
        <div className="flex justify-between border-t-2 border-slate-900 pt-2 text-base font-bold"><span>Total EGP · الإجمالي</span><span className="num">{money(totals.total)}</span></div>
        {totals.wht.gt(0) && (
          <>
            <div className="flex justify-between"><span className="text-slate-500">WHT {inv.whtRate.toString()}% · خصم الضريبة</span><span className="num">-{money(totals.wht)}</span></div>
            <div className="flex justify-between font-semibold"><span>Net due EGP · الصافي المستحق</span><span className="num">{money(totals.due)}</span></div>
          </>
        )}
      </div>

      {inv.notes && <p className="mt-10 whitespace-pre-line text-slate-600">{inv.notes}</p>}
    </Sheet>
  );
}
