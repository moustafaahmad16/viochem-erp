import type { ReactNode } from "react";
import { creditNoteDocs } from "./credit-note";
import { deliveryNoteDocs } from "./delivery-note";
import { invoiceDocs } from "./invoice";
import { purchaseOrderDocs } from "./purchase-order";
import { quoteDocs } from "./quote";
import { statementDocs } from "./statement";

/** One printable document: its sheet, and the name its PDF file gets (its number, usually). */
export type PrintDoc = { id: number; name: string; node: ReactNode };

/**
 * Every kind of document that can be printed one at a time or several at once from its list.
 * To add a kind: write a function that loads the printable ones among some ids and returns their
 * sheets, add it here, and put <SelectBox> / <SelectAllBox> in its list inside <BulkPrint type=…>.
 */
export const PRINTABLE = {
  invoices: { title: "Sales invoices", load: invoiceDocs },
  quotes: { title: "Quotations", load: quoteDocs },
  "purchase-orders": { title: "Purchase orders", load: purchaseOrderDocs },
  "credit-notes": { title: "Credit notes", load: creditNoteDocs },
  "delivery-notes": { title: "Delivery notes", load: deliveryNoteDocs },
  statements: { title: "Statements", load: statementDocs },
} satisfies Record<string, { title: string; load: (ids: number[]) => Promise<PrintDoc[]> }>;

export type PrintableKind = keyof typeof PRINTABLE;

/** Most documents printed or downloaded at once. */
export const MAX_BULK = 100;

export const isPrintable = (kind: string): kind is PrintableKind => Object.hasOwn(PRINTABLE, kind);

/** "3,1,2" → [3, 1, 2]: whole positive numbers only, no repeats, at most MAX_BULK. */
export function parseIds(raw: string | string[] | undefined | null): number[] {
  const text = Array.isArray(raw) ? raw.join(",") : (raw ?? "");
  const ids = text.split(",").map((s) => Number(s.trim())).filter((n) => Number.isSafeInteger(n) && n > 0);
  return [...new Set(ids)].slice(0, MAX_BULK);
}

/** The printable documents among the ids, in the order the ids were given. */
export async function loadDocs(kind: PrintableKind, ids: number[]): Promise<PrintDoc[]> {
  if (ids.length === 0) return [];
  const docs = await PRINTABLE[kind].load(ids);
  const order = new Map(ids.map((id, i) => [id, i]));
  return docs.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}
