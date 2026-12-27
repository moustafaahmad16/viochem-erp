import { db } from "@/lib/db";
import { numberForms } from "@/lib/paging";
import { isDraftNote } from "@/lib/delivery-number";
import { prepare, score } from "@/lib/search";
import { batchName } from "@/lib/services/batches";

export type FindHit = { href: string; label: string; detail?: string };
export type FindGroup = { title: string; hits: FindHit[] };

const LIMIT = 5;

/** The best few records whose name, code or extra words fit what was typed. */
function best<T>(rows: T[], query: string, text: (r: T) => { label: string; keywords?: string }): T[] {
  return rows
    .map((r, i) => ({ r, i, s: score(prepare(text(r)), query) }))
    .filter((x): x is { r: T; i: number; s: number } => x.s !== null)
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .slice(0, LIMIT)
    .map((x) => x.r);
}

/**
 * Everything that fits what was typed in the "Find anything" box: customers and suppliers by
 * name, products by name, code or CAS number, and documents and batches by their number.
 * Group titles are in English, for the caller to translate.
 */
export async function findAnything(query: string): Promise<FindGroup[]> {
  const q = query.trim();
  if (!q) return [];
  const forms = numberForms(q);
  const hasDigit = /[0-9٠-٩]/.test(q);
  const contains = (field: string) => forms.map((n) => ({ [field]: { contains: n } }));
  const recent = { orderBy: { id: "desc" as const }, take: LIMIT };

  const [customers, suppliers, items] = await Promise.all([
    db.customer.findMany({ select: { id: true, name: true } }),
    db.supplier.findMany({ select: { id: true, name: true } }),
    db.item.findMany({ select: { id: true, name: true, publicName: true, otherNames: true, code: true, casNumber: true, active: true } }),
  ]);
  const groups: FindGroup[] = [
    { title: "Customers", hits: best(customers, q, (c) => ({ label: c.name })).map((c) => ({ href: `/customers/${c.id}`, label: c.name })) },
    { title: "Suppliers", hits: best(suppliers, q, (s) => ({ label: s.name })).map((s) => ({ href: `/suppliers/${s.id}`, label: s.name })) },
    {
      title: "Products",
      hits: best(items, q, (i) => ({ label: i.name, keywords: `${i.code} ${i.casNumber ?? ""} ${i.publicName ?? ""} ${i.otherNames ?? ""}` })).map((i) => ({ href: `/products/${i.id}`, label: i.name, detail: [i.code, i.casNumber && `CAS ${i.casNumber}`].filter(Boolean).join(" · ") })),
    },
  ];

  if (hasDigit || /[a-z]{2,}-/i.test(q)) {
    const [invoices, quotes, notes, credits, shipments, orders, rfqs, requests, cheques, lots] = await Promise.all([
      db.invoice.findMany({ where: { OR: contains("number") }, include: { customer: true }, ...recent }),
      db.quote.findMany({ where: { OR: contains("number") }, include: { customer: true }, ...recent }),
      db.deliveryNote.findMany({ where: { OR: contains("number") }, include: { customer: true }, ...recent }),
      db.creditNote.findMany({ where: { OR: contains("number") }, include: { customer: true }, ...recent }),
      db.shipment.findMany({ where: { OR: [...contains("ref"), ...contains("supplierInvoiceNo")] }, include: { supplier: true }, ...recent }),
      db.purchaseOrder.findMany({ where: { OR: contains("number") }, include: { supplier: true }, ...recent }),
      db.rfq.findMany({ where: { OR: contains("number") }, ...recent }),
      db.customerRequest.findMany({ where: { OR: contains("number") }, include: { customer: true }, ...recent }),
      db.cheque.findMany({ where: { OR: [...contains("number"), ...contains("chequeNo")] }, include: { customer: true, supplier: true }, ...recent }),
      db.lot.findMany({ where: { OR: [...contains("lotNo"), ...contains("supplierBatchNo")] }, include: { item: true }, ...recent }),
    ]);
    // A number was typed, so documents come before names.
    groups.unshift(
      { title: "Invoices", hits: invoices.map((d) => ({ href: `/invoices/${d.id}`, label: d.number, detail: d.customer.name })) },
      { title: "Quotations", hits: quotes.map((d) => ({ href: `/quotes/${d.id}`, label: d.number, detail: d.customer.name })) },
      { title: "Delivery notes", hits: notes.map((d) => ({ href: `/delivery-notes/${d.id}`, label: isDraftNote(d.number) ? "Draft delivery note" : d.number, detail: d.customer.name })) },
      { title: "Credit notes", hits: credits.map((d) => ({ href: `/credit-notes/${d.id}`, label: d.number, detail: d.customer.name })) },
      { title: "Shipments", hits: shipments.map((d) => ({ href: `/shipments/${d.id}`, label: d.ref, detail: [d.supplier.name, d.supplierInvoiceNo].filter(Boolean).join(" · ") })) },
      { title: "Purchase orders", hits: orders.map((d) => ({ href: `/purchase-orders/${d.id}`, label: d.number, detail: d.supplier.name })) },
      { title: "Requests for quotation", hits: rfqs.map((d) => ({ href: `/rfqs/${d.id}`, label: d.number })) },
      { title: "Customer requests", hits: requests.map((d) => ({ href: `/requests/${d.id}`, label: d.number, detail: d.customer.name })) },
      { title: "Cheques", hits: cheques.map((d) => ({ href: `/cheques/${d.id}`, label: `${d.number} · ${d.chequeNo}`, detail: (d.customer ?? d.supplier)?.name })) },
      { title: "Batches", hits: lots.map((l) => ({ href: `/stock/batches/${l.id}`, label: batchName(l), detail: l.item.name })) },
    );
  }
  return groups.filter((g) => g.hits.length > 0);
}
