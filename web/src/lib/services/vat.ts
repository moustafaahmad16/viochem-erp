import Decimal from "decimal.js";
import { addDays } from "@/lib/dates";
import { balancesBefore, CODES, type GlEntry, type Ledger } from "./gl";

/**
 * The monthly VAT return (إقرار ضريبة القيمة المضافة), read from the general ledger so it always
 * agrees with the books: VAT on sales (2210) less VAT paid on purchases (1410) is what is owed to
 * the tax authority for the month. Manual journal entries on either account, such as paying the
 * VAT over or a correction, are shown apart: they settle the balance, they aren't part of the month's VAT.
 */

const ZERO = new Decimal(0);

export type VatRow = { date: Date; ref: string; href?: string; memo: string; kind: VatKind; base: Decimal | null; vat: Decimal };
export type VatKind = "invoice" | "credit" | "purchase" | "import" | "expense" | "asset" | "other";

/** What kind of document an entry came from, by the page it links to. */
function kindOf(e: GlEntry): VatKind {
  const h = e.href ?? "";
  if (h.startsWith("/invoices/")) return "invoice";
  if (h.startsWith("/credit-notes/")) return "credit";
  if (e.localPurchase) return "purchase";
  if (h.startsWith("/shipments/")) return "import";
  if (h.startsWith("/expenses")) return "expense";
  if (h.startsWith("/ledger/assets/")) return "asset";
  return "other";
}

/** The day of the first entry on a VAT account, for the months to pick from. */
export function firstVatDate(gl: Ledger): Date | null {
  return gl.entries.find((e) => !e.kind && e.lines.some((l) => l.code === CODES.vatOut || l.code === CODES.vatIn))?.date ?? null;
}

/** What is owed to the tax authority for VAT before a day: the credit on 2210 less the debit on 1410. */
function owedBefore(gl: Ledger, day: Date) {
  const b = balancesBefore(gl, day);
  const out = b.get(CODES.vatOut);
  const inp = b.get(CODES.vatIn);
  return (out ? out.credit.minus(out.debit) : ZERO).minus(inp ? inp.debit.minus(inp.credit) : ZERO);
}

export function vatReturn(gl: Ledger, from: Date, to: Date) {
  const sales: VatRow[] = [];
  const purchases: VatRow[] = [];
  const other: VatRow[] = [];
  for (const e of gl.entries) {
    if (e.date < from || e.date > to || e.kind) continue;
    const vatOut = e.lines.filter((l) => l.code === CODES.vatOut).reduce((s, l) => s.plus(l.credit).minus(l.debit), ZERO);
    const vatIn = e.lines.filter((l) => l.code === CODES.vatIn).reduce((s, l) => s.plus(l.debit).minus(l.credit), ZERO);
    if (vatOut.isZero() && vatIn.isZero()) continue;
    const kind = e.manualId ? "other" : kindOf(e);
    const row = { date: e.date, ref: e.ref, href: e.href, memo: e.memo, kind };
    if (kind === "other") {
      // Shown as its effect on what is owed: paying VAT over lowers it.
      other.push({ ...row, base: null, vat: vatOut.minus(vatIn) });
    } else if (kind === "invoice" || kind === "credit") {
      // Sales before VAT: credited to sales on an invoice, debited to returns on a credit note.
      const base = e.lines.filter((l) => l.code === CODES.sales || l.code === CODES.salesNonTaxed || l.code === CODES.returns).reduce((s, l) => s.plus(l.credit).minus(l.debit), ZERO);
      sales.push({ ...row, base, vat: vatOut });
    } else {
      // What was bought, before VAT. Import VAT is paid on the customs value, which the books don't hold.
      const base = kind === "import" ? null : e.lines.filter((l) => l.code !== CODES.vatIn).reduce((s, l) => s.plus(l.debit), ZERO);
      purchases.push({ ...row, base, vat: vatIn });
    }
  }
  const sum = (rows: VatRow[], f: (r: VatRow) => Decimal | null) => rows.reduce((s, r) => s.plus(f(r) ?? ZERO), ZERO);
  const outputVat = sum(sales, (r) => r.vat);
  const inputVat = sum(purchases, (r) => r.vat);
  const opening = owedBefore(gl, from);
  return {
    from,
    to,
    sales,
    purchases,
    other,
    salesBase: sum(sales, (r) => r.base),
    outputVat,
    inputVat,
    /** The month's VAT: positive is owed to the tax authority, negative is a credit carried forward. */
    net: outputVat.minus(inputVat),
    otherTotal: sum(other, (r) => r.vat),
    /** Owed (positive) or in credit (negative) at the start of the month, from earlier months. */
    opening,
    /** Owed or in credit at the end of the month, after any payments recorded in it. */
    closing: owedBefore(gl, addDays(to, 1)),
  };
}

export type VatReturn = ReturnType<typeof vatReturn>;
