import Decimal from "decimal.js";
import { invoiceTotals, supplierBill } from "@/lib/costing";
import { dayOf, formatDate, today } from "@/lib/dates";
import { db } from "@/lib/db";
import { aging, settle, type Bill, type Credit, type SettledBill } from "@/lib/ledger";
import { customerSettled, supplierSettled } from "./payments";

/**
 * What customers owe VIOCHEM and what VIOCHEM owes suppliers, worked out from invoices, shipments
 * and payments every time, so the balances can never drift from the documents behind them.
 */

const dec = (v: { toString(): string }) => new Decimal(v.toString());

export type BillInfo = { label: string; href?: string };
export type StatementLine = { date: Date; label: string; href?: string; detail?: string; charge: Decimal; payment: Decimal; balance: Decimal };

export type Account = {
  currency: string;
  bills: (SettledBill & BillInfo)[];
  balance: Decimal;
  overdue: Decimal;
  aging: Decimal[];
  statement: StatementLine[];
};

/**
 * What a posted invoice adds to what the customer owes. Invoices with withholding tax booked when posted
 * (whtAtPosting) take the tax off here; the others bill the full total and their payment records the tax.
 */
export function receivable(inv: { lines: { qty: Decimal.Value; unitPrice: Decimal.Value }[]; vatRate: { toString(): string }; whtRate: { toString(): string }; whtAtPosting: boolean }) {
  const t = invoiceTotals(inv.lines, inv.vatRate.toString(), inv.whtRate.toString());
  return inv.whtAtPosting ? t.due : t.total;
}

/** What a posted credit note takes off what the customer owes, the same way as its invoice. */
export function creditReceivable(cn: { lines: { qty: Decimal.Value; unitPrice: Decimal.Value }[]; vatRate: { toString(): string }; whtRate: { toString(): string }; invoice: { whtAtPosting: boolean } }) {
  const t = invoiceTotals(cn.lines, cn.vatRate.toString(), cn.whtRate.toString());
  return cn.invoice.whtAtPosting ? t.due : t.total;
}

/** The day an import is owed to its supplier: the date on their invoice, or the order date until it is known. */
export const billDate = (sh: { invoiceDate: Date | null; orderDate: Date }) => sh.invoiceDate ?? sh.orderDate;

const METHOD: Record<string, string> = { CASH: "Cash", BANK_TRANSFER: "Bank transfer", CHEQUE: "Cheque" };
export const methodLabel = (m: string) => METHOD[m] ?? m;

/** "Offset against customer X · USD 1,000.00 at 50" on a statement line. */
function offsetDetail(o: { currency: string; amount: { toString(): string }; fxRate: { toString(): string }; notes: string | null }, name: string, side: "customer" | "supplier") {
  const fx = o.currency !== "EGP" ? `${o.currency} ${dec(o.amount).toFixed(2)} at ${dec(o.fxRate).toString()}` : null;
  return [side === "customer" ? `Offset against customer ${name}` : `Offset against supplier ${name}`, fx, o.notes].filter(Boolean).join(" · ");
}

type Entry = { date: Date; order: number; label: string; href?: string; detail?: string; charge: Decimal; payment: Decimal };

function account(currency: string, bills: (Bill & BillInfo)[], credits: Credit[], entries: Entry[], asOf: Date): Account {
  const info = new Map(bills.map((b) => [b.key, b]));
  const result = settle(bills, credits);
  let running = new Decimal(0);
  const statement = [...entries]
    .sort((a, b) => a.date.getTime() - b.date.getTime() || a.order - b.order)
    .map((e) => {
      running = running.plus(e.charge).minus(e.payment);
      return { ...e, balance: running };
    });
  const buckets = aging(result.bills, asOf);
  return {
    currency,
    bills: result.bills.map((b) => ({ ...b, label: info.get(b.key)!.label, href: info.get(b.key)!.href })),
    balance: result.balance,
    overdue: buckets.slice(1).reduce((s, v) => s.plus(v), new Decimal(0)),
    aging: buckets,
    statement,
  };
}

const CHEQUE_STATUS: Record<string, string> = { PENDING: "Pending", DEPOSITED: "Deposited", CLEARED: "Cleared", BOUNCED: "Bounced" };

/** A cheque counts as paid when received or written; if it bounces, a second line bills it again. */
function chequeEntries(
  ch: { id: number; number: string; chequeNo: string; bank: string | null; date: Date; dueDate: Date; amount: { toString(): string }; status: string; bouncedOn: Date | null },
  forDoc: string | null,
): Entry[] {
  const href = `/cheques/${ch.id}`;
  const amount = dec(ch.amount);
  const zero = new Decimal(0);
  const paid: Entry = {
    date: ch.date,
    order: 1e9 + 1e6 + ch.id,
    label: ch.number,
    href,
    detail: [`Cheque ${ch.chequeNo}`, ch.bank, `Due ${formatDate(ch.dueDate)}`, CHEQUE_STATUS[ch.status], forDoc].filter(Boolean).join(" · "),
    charge: zero,
    payment: amount,
  };
  if (ch.status !== "BOUNCED" || !ch.bouncedOn) return [paid];
  return [paid, { date: ch.bouncedOn, order: 1e9 + 2e6 + ch.id, label: ch.number, href, detail: `Cheque bounced · Cheque ${ch.chequeNo}`, charge: amount, payment: zero }];
}

/** Each customer's account, in EGP. */
export async function customerAccounts(where: { id?: number } = {}) {
  const asOf = today();
  const customers = await db.customer.findMany({
    where,
    orderBy: { name: "asc" },
    include: {
      invoices: { where: { status: "POSTED" }, include: { lines: true } },
      payments: { include: { invoice: true } },
      creditNotes: { where: { status: "POSTED" }, include: { lines: true, invoice: true } },
      cheques: { include: { invoice: true } },
      offsets: { include: { supplier: true } },
    },
  });
  return customers.map((c) => {
    const bills: (Bill & BillInfo)[] = [];
    const credits: Credit[] = [];
    const entries: Entry[] = [];
    const opening = dec(c.openingBalance);
    const openingDate = c.openingBalanceDate ?? dayOf(c.createdAt);
    if (opening.gt(0)) bills.push({ key: "opening", date: openingDate, dueDate: openingDate, amount: opening, label: "Opening balance" });
    if (opening.lt(0)) credits.push({ amount: opening.neg() });
    if (!opening.isZero()) entries.push({ date: openingDate, order: 0, label: "Opening balance", charge: Decimal.max(opening, 0), payment: Decimal.max(opening.neg(), 0) });

    for (const inv of c.invoices) {
      const amount = receivable(inv);
      const key = `inv:${inv.id}`;
      bills.push({ key, date: inv.date, dueDate: inv.dueDate ?? inv.date, amount, label: inv.number, href: `/invoices/${inv.id}` });
      entries.push({ date: inv.date, order: inv.id, label: inv.number, href: `/invoices/${inv.id}`, charge: amount, payment: new Decimal(0) });
    }
    // A credit note always reduces its own invoice first.
    for (const cn of c.creditNotes) {
      const amount = creditReceivable(cn);
      credits.push({ amount, billKey: `inv:${cn.invoiceId}` });
      entries.push({ date: cn.date, order: 5e8 + cn.id, label: cn.number, href: `/credit-notes/${cn.id}`, detail: `Credit for ${cn.invoice.number}`, charge: new Decimal(0), payment: amount });
    }
    for (const p of c.payments) {
      const settled = customerSettled(p);
      credits.push({ amount: settled, billKey: p.invoiceId ? `inv:${p.invoiceId}` : null });
      entries.push({
        date: p.date,
        order: 1e9 + p.id,
        label: p.number,
        detail: [
          dec(p.amount).gt(0) && methodLabel(p.method),
          p.reference,
          p.invoice && `for ${p.invoice.number}`,
          dec(p.wht).gt(0) && `Tax deducted ${dec(p.wht).toFixed(2)}`,
          dec(p.writeOff).gt(0) && `Written off ${dec(p.writeOff).toFixed(2)}`,
          dec(p.writeOff).lt(0) && `Credit closed ${dec(p.writeOff).neg().toFixed(2)}`,
        ]
          .filter(Boolean)
          .join(" · "),
        charge: new Decimal(0),
        payment: settled,
      });
    }
    for (const ch of c.cheques) {
      if (ch.status !== "BOUNCED") credits.push({ amount: dec(ch.amount), billKey: ch.invoiceId ? `inv:${ch.invoiceId}` : null });
      entries.push(...chequeEntries(ch, ch.invoice && `for ${ch.invoice.number}`));
    }
    // Set against what VIOCHEM owes the same company as a supplier: settles the oldest invoices first.
    for (const o of c.offsets) {
      const amount = dec(o.amountEgp);
      credits.push({ amount });
      entries.push({ date: o.date, order: 1e9 + 3e6 + o.id, label: o.number, detail: offsetDetail(o, o.supplier.name, "supplier"), charge: new Decimal(0), payment: amount });
    }
    return { customer: c, payments: c.payments, ...account("EGP", bills, credits, entries, asOf) };
  });
}

/** Each supplier's accounts, one per currency they are billed in. */
export async function supplierAccounts(where: { id?: number } = {}) {
  const asOf = today();
  const suppliers = await db.supplier.findMany({
    where,
    orderBy: { name: "asc" },
    include: { shipments: { include: { lines: true } }, payments: { include: { shipment: true } }, cheques: { include: { shipment: true } }, offsets: { include: { customer: true } }, customer: true },
  });
  return suppliers.map((s) => {
    const byCurrency = new Map<string, { bills: (Bill & BillInfo)[]; credits: Credit[]; entries: Entry[] }>();
    const group = (cur: string) => {
      if (!byCurrency.has(cur)) byCurrency.set(cur, { bills: [], credits: [], entries: [] });
      return byCurrency.get(cur)!;
    };
    const opening = dec(s.openingBalance);
    const openingDate = s.openingBalanceDate ?? dayOf(s.createdAt);
    if (!opening.isZero()) {
      const g = group(s.currency);
      if (opening.gt(0)) g.bills.push({ key: "opening", date: openingDate, dueDate: openingDate, amount: opening, label: "Opening balance" });
      else g.credits.push({ amount: opening.neg() });
      g.entries.push({ date: openingDate, order: 0, label: "Opening balance", charge: Decimal.max(opening, 0), payment: Decimal.max(opening.neg(), 0) });
    }
    for (const sh of s.shipments) {
      // The goods, plus the VAT on a local supplier's invoice.
      const { goods, total: amount } = supplierBill(sh);
      if (goods.isZero()) continue;
      const g = group(sh.currency);
      const key = `shp:${sh.id}`;
      const billed = billDate(sh);
      const dueDate = sh.dueDate ?? new Date(billed.getTime() + s.paymentTermsDays * 86_400_000);
      g.bills.push({ key, date: billed, dueDate, amount, label: sh.ref, href: `/shipments/${sh.id}` });
      g.entries.push({
        date: billed,
        order: sh.id,
        label: sh.ref,
        href: `/shipments/${sh.id}`,
        detail: sh.supplierInvoiceNo ? `Invoice ${sh.supplierInvoiceNo}` : undefined,
        charge: amount,
        payment: new Decimal(0),
      });
    }
    for (const p of s.payments) {
      const g = group(p.currency);
      const settled = supplierSettled(p);
      g.credits.push({ amount: settled, billKey: p.shipmentId ? `shp:${p.shipmentId}` : null });
      g.entries.push({
        date: p.date,
        order: 1e9 + p.id,
        label: p.number,
        detail: [methodLabel(p.method), p.reference, p.shipment && `for ${p.shipment.ref}`, dec(p.wht).gt(0) && `Tax kept back ${dec(p.wht).toFixed(2)}`].filter(Boolean).join(" · "),
        charge: new Decimal(0),
        payment: settled,
      });
    }
    for (const ch of s.cheques) {
      const g = group("EGP");
      if (ch.status !== "BOUNCED") g.credits.push({ amount: dec(ch.amount), billKey: ch.shipmentId ? `shp:${ch.shipmentId}` : null });
      g.entries.push(...chequeEntries(ch, ch.shipment && `for ${ch.shipment.ref}`));
    }
    for (const o of s.offsets) {
      const g = group(o.currency);
      const amount = dec(o.amount);
      g.credits.push({ amount });
      g.entries.push({ date: o.date, order: 1e9 + 3e6 + o.id, label: o.number, detail: offsetDetail(o, o.customer.name, "customer"), charge: new Decimal(0), payment: amount });
    }
    const accounts = [...byCurrency.entries()]
      .sort(([a], [b]) => (a === s.currency ? -1 : b === s.currency ? 1 : a.localeCompare(b)))
      .map(([cur, g]) => account(cur, g.bills, g.credits, g.entries, asOf));
    return { supplier: s, payments: s.payments, accounts };
  });
}

export type Period = { from?: Date; to?: Date };

/**
 * A statement cut to a period: the balance brought forward from before it, its lines, what was
 * charged and paid in it, and the balance at its end. Lines must be in date order with a running balance.
 */
export function statementFor<L extends { date: Date; balance: Decimal }>(lines: L[], { from, to }: Period, amounts: (l: L) => { in: Decimal; out: Decimal }) {
  const zero = new Decimal(0);
  const before = from ? lines.filter((l) => l.date < from) : [];
  const upTo = to ? lines.filter((l) => l.date <= to) : lines;
  const rows = upTo.filter((l) => !from || l.date >= from);
  return {
    opening: before.length ? before[before.length - 1].balance : zero,
    rows,
    in: rows.reduce((s, l) => s.plus(amounts(l).in), zero),
    out: rows.reduce((s, l) => s.plus(amounts(l).out), zero),
    closing: upTo.length ? upTo[upTo.length - 1].balance : zero,
  };
}

/** Totals per currency, for the summary at the top of a list. */
export function totalsByCurrency(accounts: Account[]) {
  const totals = new Map<string, { balance: Decimal; overdue: Decimal }>();
  for (const a of accounts) {
    const t = totals.get(a.currency) ?? { balance: new Decimal(0), overdue: new Decimal(0) };
    totals.set(a.currency, { balance: t.balance.plus(a.balance), overdue: t.overdue.plus(a.overdue) });
  }
  return [...totals.entries()].map(([currency, t]) => ({ currency, ...t }));
}
