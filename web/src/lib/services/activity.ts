import { db } from "@/lib/db";

/**
 * The activity log on the admin page: who created, posted, cancelled or deleted what, and when.
 * Each server action writes one line after its step has worked. Writing it must never undo or
 * block what the user did, so a failure here only leaves a line on stderr.
 */

/** The records the log points at, where each one opens, and how its number or name is found. */
export const ACTIVITY_KINDS = {
  invoice: { label: "Invoice", path: "/invoices/" },
  quote: { label: "Quotation", path: "/quotes/" },
  deliveryNote: { label: "Delivery note", path: "/delivery-notes/" },
  creditNote: { label: "Credit note", path: "/credit-notes/" },
  request: { label: "Customer request", path: "/requests/" },
  purchaseOrder: { label: "Purchase order", path: "/purchase-orders/" },
  rfq: { label: "RFQ", path: "/rfqs/" },
  shipment: { label: "Shipment", path: "/shipments/" },
  product: { label: "Product", path: "/products/" },
  lot: { label: "Batch", path: "/stock/lots/" },
  customer: { label: "Customer", path: "/customers/" },
  supplier: { label: "Supplier", path: "/suppliers/" },
  customerPayment: { label: "Payment received", path: null },
  supplierPayment: { label: "Payment made", path: null },
  cheque: { label: "Cheque", path: "/cheques/" },
  offset: { label: "Offset", path: null },
  expense: { label: "Expense", path: null },
  account: { label: "Bank or cash account", path: "/accounts/" },
  journal: { label: "Journal entry", path: "/ledger/journal/" },
  ledgerAccount: { label: "Ledger account", path: null },
  asset: { label: "Fixed asset", path: "/ledger/assets/" },
  user: { label: "User", path: null },
  role: { label: "Role", path: "/users/roles/" },
  settings: { label: "Settings", path: null },
  data: { label: "Data", path: null },
} as const satisfies Record<string, { label: string; path: string | null }>;

export type ActivityKind = keyof typeof ACTIVITY_KINDS;

export type ActivityEntry = {
  /** What was done, in English, like "Posted invoice". It is looked up in the Arabic dictionary when shown. */
  action: string;
  kind?: ActivityKind;
  id?: number | null;
  /** The record's number or name. Looked up from kind and id when left out; give it for a record that is being deleted. */
  ref?: string | null;
  /** Anything more, like a reason or an amount. */
  detail?: string | null;
};

type Who = { id: number; name: string } | null;

const both = (a: string | null | undefined, b: string | null | undefined) => [a, b].filter(Boolean).join(" ") || null;

/** The number or name of a record as people know it: INV-2026-0012, a customer's name, a product's code and name. */
export async function activityRef(kind: ActivityKind, id: number): Promise<string | null> {
  const where = { where: { id } };
  switch (kind) {
    case "invoice": return (await db.invoice.findUnique(where))?.number ?? null;
    case "quote": return (await db.quote.findUnique(where))?.number ?? null;
    case "deliveryNote": return (await db.deliveryNote.findUnique(where))?.number ?? null;
    case "creditNote": return (await db.creditNote.findUnique(where))?.number ?? null;
    case "request": return (await db.customerRequest.findUnique(where))?.number ?? null;
    case "purchaseOrder": return (await db.purchaseOrder.findUnique(where))?.number ?? null;
    case "rfq": return (await db.rfq.findUnique(where))?.number ?? null;
    case "shipment": return (await db.shipment.findUnique(where))?.ref ?? null;
    case "product": {
      const i = await db.item.findUnique(where);
      return i ? both(i.code, i.name) : null;
    }
    case "lot": {
      const l = await db.lot.findUnique({ where: { id }, include: { item: true } });
      return l ? both(l.lotNo, l.item.name) : null;
    }
    case "customer": return (await db.customer.findUnique(where))?.name ?? null;
    case "supplier": return (await db.supplier.findUnique(where))?.name ?? null;
    case "customerPayment": return (await db.customerPayment.findUnique(where))?.number ?? null;
    case "supplierPayment": return (await db.supplierPayment.findUnique(where))?.number ?? null;
    case "cheque": return (await db.cheque.findUnique(where))?.number ?? null;
    case "offset": return (await db.offset.findUnique(where))?.number ?? null;
    case "expense": return (await db.expense.findUnique(where))?.number ?? null;
    case "account": return (await db.moneyAccount.findUnique(where))?.name ?? null;
    case "journal": return (await db.journalEntry.findUnique(where))?.number ?? null;
    case "ledgerAccount": {
      const a = await db.ledgerAccount.findUnique(where);
      return a ? both(a.code, a.name) : null;
    }
    case "asset": {
      const a = await db.fixedAsset.findUnique(where);
      return a ? both(a.number, a.name) : null;
    }
    case "user": return (await db.user.findUnique(where))?.name ?? null;
    case "role": return (await db.accessRole.findUnique(where))?.name ?? null;
    default: return null;
  }
}

/** Writes one line of the log for this user. Never throws. */
export async function recordActivity(user: Who, entry: ActivityEntry): Promise<void> {
  try {
    const id = entry.id ?? null;
    const ref = entry.ref ?? (entry.kind && id !== null ? await activityRef(entry.kind, id) : null);
    await db.activityLog.create({
      data: {
        userId: user?.id ?? null,
        userName: (user?.name ?? "System").slice(0, 200),
        action: entry.action.slice(0, 200),
        kind: entry.kind ?? null,
        recordId: id,
        ref: ref?.slice(0, 300) ?? null,
        detail: entry.detail?.slice(0, 2000) || null,
      },
    });
  } catch (e) {
    process.stderr.write(`Couldn't write the activity log: ${e}\n`);
  }
}

/** Where a line of the log opens: the record itself, while it is still there to open. */
export function activityHref(row: { action: string; kind: string | null; recordId: number | null }): string | null {
  const kind = row.kind && row.kind in ACTIVITY_KINDS ? ACTIVITY_KINDS[row.kind as ActivityKind] : null;
  if (!kind?.path || row.recordId === null || row.action.startsWith("Deleted")) return null;
  return `${kind.path}${row.recordId}`;
}
