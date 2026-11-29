import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { db } from "@/lib/db";
import { customerAddress, qty } from "@/lib/format";
import { PrintButton } from "../../invoices/[id]/print-button";

export const metadata = { title: "Delivery note" };

/** Bilingual (English / Arabic) delivery note (إذن تسليم), laid out for A4 portrait. No prices: it goes with the goods. */
export default async function PrintDeliveryNotePage({ params }: PageProps<"/print/delivery-notes/[id]">) {
  await requireUser();
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const n = await db.deliveryNote.findUnique({
    where: { id },
    include: { customer: true, quote: true, lines: { include: { item: true }, orderBy: { id: "asc" } } },
  });
  if (!n) notFound();
  const address = n.deliverTo ?? customerAddress(n.customer);

  return (
    <div className="min-h-screen bg-slate-100 py-8 print:bg-white print:py-0">
      <style>{`@page { size: A4 portrait; margin: 12mm; }`}</style>
      <div className="mx-auto mb-4 flex max-w-[210mm] justify-end print:hidden">
        <PrintButton />
      </div>
      <article dir="ltr" className="mx-auto max-w-[210mm] bg-white p-12 text-[13px] text-slate-900 shadow print:p-0 print:shadow-none">
        {n.status === "CANCELLED" && <div className="mb-4 rounded border-2 border-red-600 py-2 text-center text-lg font-bold text-red-600">CANCELLED · ملغي</div>}
        <header className="flex items-start justify-between border-b-2 border-brand-600 pb-5 shadow-[0_2px_0_0_var(--color-accent-500)]">
          <div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="Viochem for Trading and Industry" className="h-16 w-auto" />
          </div>
          <div className="text-right">
            <div className="text-xl font-semibold">Delivery note</div>
            <div className="text-xl font-semibold" dir="rtl">إذن تسليم</div>
          </div>
        </header>

        <section className="mt-6 grid grid-cols-2 gap-8">
          <div>
            <div className="text-xs uppercase text-slate-500">Deliver to · التسليم إلى</div>
            <div className="mt-1 text-base font-semibold">{n.customer.name}</div>
            {address && <div className="whitespace-pre-line text-slate-600">{address}</div>}
            {n.customer.phone && <div className="text-slate-600">Tel. · تليفون: {n.customer.phone}</div>}
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 self-start text-right">
            <dt className="text-slate-500">Delivery note no. · رقم الإذن</dt>
            <dd className="font-semibold">{n.number}</dd>
            <dt className="text-slate-500">Date · التاريخ</dt>
            <dd>{formatDate(n.date)}</dd>
            <dt className="text-slate-500">Quotation · عرض السعر</dt>
            <dd>{n.quote.number}</dd>
            {n.carrier && (
              <>
                <dt className="text-slate-500">Driver / carrier · السائق / الناقل</dt>
                <dd>{n.carrier}</dd>
              </>
            )}
          </dl>
        </section>

        <table className="mt-8 w-full">
          <thead>
            <tr className="border-b border-slate-300 text-left text-xs text-slate-500 [&>th]:pb-2">
              <th className="w-10">#</th>
              <th>Product · الصنف</th>
              <th>Code · الكود</th>
              <th className="text-right">Qty · الكمية</th>
            </tr>
          </thead>
          <tbody>
            {n.lines.map((l, i) => (
              <tr key={l.id} className="border-b border-slate-100 [&>td]:py-2.5">
                <td className="text-slate-500">{i + 1}</td>
                <td>
                  <div className="font-medium">{l.item.name}</div>
                  {l.item.casNumber && <div className="text-xs text-slate-500">CAS {l.item.casNumber}</div>}
                </td>
                <td className="text-slate-600">{l.item.code}</td>
                <td className="num">{qty(l.qty)} {l.item.unit}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {n.notes && <p className="mt-8 whitespace-pre-line text-slate-600">{n.notes}</p>}

        <p className="mt-8 text-xs text-slate-500">
          Received the goods above in good condition. · <span dir="rtl">استلمت الأصناف المذكورة أعلاه بحالة جيدة.</span>
        </p>
        <section className="mt-6 grid grid-cols-2 gap-8 break-inside-avoid">
          {[
            ["Delivered by", "المسلِّم"],
            ["Received by", "المستلِم"],
          ].map(([en, ar]) => (
            <div key={en} className="rounded border border-slate-300 p-4">
              <div className="font-semibold">{en} · <span dir="rtl">{ar}</span></div>
              <div className="mt-6 space-y-6 text-slate-500">
                <div className="border-b border-dotted border-slate-400 pb-1">Name · الاسم</div>
                <div className="border-b border-dotted border-slate-400 pb-1">Signature · التوقيع</div>
                <div className="border-b border-dotted border-slate-400 pb-1">Date · التاريخ</div>
              </div>
            </div>
          ))}
        </section>
      </article>
    </div>
  );
}
