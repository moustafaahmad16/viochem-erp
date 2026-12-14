import Decimal from "decimal.js";
import { db } from "@/lib/db";
import { addDays, today } from "@/lib/dates";
import { invoiceTotals } from "@/lib/costing";
import { batchName } from "./batches";

const dec = (v: { toString(): string } | null | undefined) => new Decimal(v == null ? 0 : v.toString());

export type MarginGroup = "item" | "customer" | "shipment" | "lot";

export type MarginRow = { key: string; label: string; sub?: string; unit?: string; qty: Decimal; revenue: Decimal; cost: Decimal; margin: Decimal; marginPct: Decimal };

/**
 * Sales margin from posted invoices, using the real landed cost of the exact lots that were sold.
 * Goods returned on credit notes come off at the price credited and the cost they went back in at;
 * price allowances reduce sales only.
 */
export async function marginReport(from: Date, to: Date, groupBy: MarginGroup): Promise<{ rows: MarginRow[]; total: MarginRow }> {
  const moves = await db.stockMove.findMany({
    where: { date: { gte: from, lte: to }, OR: [{ kind: "SALE", invoiceLine: { invoice: { status: "POSTED" } } }, { kind: "RETURN" }] },
    include: {
      lot: { include: { item: true, shipmentLine: { include: { shipment: { include: { supplier: true } } } } } },
      invoiceLine: { include: { invoice: { include: { customer: true } } } },
      creditLine: { include: { creditNote: { include: { customer: true } } } },
    },
  });
  const allowances = await db.creditNoteLine.findMany({
    where: { restock: false, creditNote: { status: "POSTED", date: { gte: from, lte: to } } },
    include: { invoiceLine: { include: { item: true } }, creditNote: { include: { customer: true } } },
  });

  const groups = new Map<string, MarginRow>();
  const blank = (key: string, label: string, sub?: string): MarginRow => ({
    key, label, sub, qty: new Decimal(0), revenue: new Decimal(0), cost: new Decimal(0), margin: new Decimal(0), marginPct: new Decimal(0),
  });

  for (const m of moves) {
    const qty = dec(m.qty).neg();
    // A sale takes stock out (negative), a return puts it back, so a return counts against sales.
    const revenue = qty.times(dec(m.invoiceLine?.unitPrice ?? m.creditLine?.unitPrice));
    const cost = qty.times(dec(m.unitCostEgp));
    const shipment = m.lot.shipmentLine?.shipment;
    const customer = m.invoiceLine?.invoice.customer ?? m.creditLine!.creditNote.customer;
    const [key, label, sub] =
      groupBy === "item" ? [`i${m.lot.itemId}`, m.lot.item.name, m.lot.item.code]
      : groupBy === "customer" ? [`c${customer.id}`, customer.name]
      : groupBy === "shipment" ? (shipment ? [`s${shipment.id}`, shipment.ref, shipment.supplier.name] : ["opening", "Opening stock"])
      : [`l${m.lotId}`, batchName(m.lot), m.lot.item.name];
    const row = groups.get(key) ?? blank(key, label, sub);
    if (groupBy === "item") row.unit = m.lot.item.unit;
    row.qty = row.qty.plus(qty);
    row.revenue = row.revenue.plus(revenue);
    row.cost = row.cost.plus(cost);
    groups.set(key, row);
  }
  for (const l of allowances) {
    const item = l.invoiceLine.item;
    const customer = l.creditNote.customer;
    const [key, label, sub] =
      groupBy === "item" ? [`i${item.id}`, item.name, item.code]
      : groupBy === "customer" ? [`c${customer.id}`, customer.name]
      : ["allowances", "Price allowances"];
    const row = groups.get(key) ?? blank(key, label, sub);
    row.revenue = row.revenue.minus(dec(l.qty).times(dec(l.unitPrice)));
    groups.set(key, row);
  }

  const finish = (r: MarginRow) => {
    r.margin = r.revenue.minus(r.cost);
    r.marginPct = r.revenue.isZero() ? new Decimal(0) : r.margin.div(r.revenue).times(100);
    return r;
  };
  const rows = [...groups.values()].map(finish).sort((a, b) => b.revenue.comparedTo(a.revenue));
  const total = finish(rows.reduce((t, r) => ({ ...t, qty: t.qty.plus(r.qty), revenue: t.revenue.plus(r.revenue), cost: t.cost.plus(r.cost) }), blank("total", "Total")));
  return { rows, total };
}

export type WithholdingRow = { customerId: number; name: string; taxId: string | null; documents: string[]; net: Decimal; wht: Decimal };

/**
 * Withholding tax customers deducted on posted invoices dated in the period, less what credit notes
 * gave back, per customer. VIOCHEM counts it against its own income tax.
 */
export async function withholdingReport(from: Date, to: Date): Promise<{ rows: WithholdingRow[]; total: { net: Decimal; wht: Decimal } }> {
  // Invoices that booked the tax when posted carry their own; for the others the payment says what was deducted.
  const where = { status: "POSTED" as const, whtRate: { gt: 0 }, date: { gte: from, lte: to } };
  const [invoices, notes, payments] = await Promise.all([
    db.invoice.findMany({ where: { ...where, whtAtPosting: true }, include: { customer: true, lines: true }, orderBy: [{ date: "asc" }, { id: "asc" }] }),
    db.creditNote.findMany({ where: { ...where, invoice: { whtAtPosting: true } }, include: { customer: true, lines: true }, orderBy: [{ date: "asc" }, { id: "asc" }] }),
    db.customerPayment.findMany({ where: { wht: { gt: 0 }, date: { gte: from, lte: to } }, include: { customer: true, invoice: true }, orderBy: [{ date: "asc" }, { id: "asc" }] }),
  ]);
  const rows = new Map<number, WithholdingRow>();
  const add = (doc: (typeof invoices)[number] | (typeof notes)[number], sign: 1 | -1) => {
    const t = invoiceTotals(doc.lines, doc.vatRate.toString(), doc.whtRate.toString());
    const row = rows.get(doc.customerId) ?? { customerId: doc.customerId, name: doc.customer.name, taxId: doc.customer.taxId, documents: [], net: new Decimal(0), wht: new Decimal(0) };
    row.documents.push(doc.number);
    row.net = row.net.plus(t.net.times(sign));
    row.wht = row.wht.plus(t.wht.times(sign));
    rows.set(doc.customerId, row);
  };
  for (const inv of invoices) add(inv, 1);
  for (const cn of notes) add(cn, -1);
  for (const p of payments) {
    const wht = dec(p.wht);
    const rate = p.invoice ? dec(p.invoice.whtRate) : new Decimal(0);
    const row = rows.get(p.customerId) ?? { customerId: p.customerId, name: p.customer.name, taxId: p.customer.taxId, documents: [], net: new Decimal(0), wht: new Decimal(0) };
    row.documents.push(p.number);
    // The amount the tax was worked out on, when the payment names an invoice and its rate.
    if (rate.gt(0)) row.net = row.net.plus(wht.times(100).div(rate).toDecimalPlaces(2));
    row.wht = row.wht.plus(wht);
    rows.set(p.customerId, row);
  }
  const list = [...rows.values()].sort((a, b) => b.wht.comparedTo(a.wht) || a.name.localeCompare(b.name));
  return { rows: list, total: { net: list.reduce((s, r) => s.plus(r.net), new Decimal(0)), wht: list.reduce((s, r) => s.plus(r.wht), new Decimal(0)) } };
}

export async function stockSummary() {
  const lots = await db.lot.findMany({ where: { qtyOnHand: { gt: 0 } }, include: { item: true } });
  const byItem = new Map<number, { itemId: number; code: string; name: string; unit: string; qty: Decimal; value: Decimal; lots: number; nextExpiry: Date | null }>();
  for (const lot of lots) {
    const row = byItem.get(lot.itemId) ?? { itemId: lot.itemId, code: lot.item.code, name: lot.item.name, unit: lot.item.unit, qty: new Decimal(0), value: new Decimal(0), lots: 0, nextExpiry: null };
    row.qty = row.qty.plus(dec(lot.qtyOnHand));
    row.value = row.value.plus(dec(lot.qtyOnHand).times(dec(lot.unitCostEgp)));
    row.lots += 1;
    if (lot.expiryDate && (!row.nextExpiry || lot.expiryDate < row.nextExpiry)) row.nextExpiry = lot.expiryDate;
    byItem.set(lot.itemId, row);
  }
  return [...byItem.values()].sort((a, b) => a.name.localeCompare(b.name));
}

type QtyValue = { qty: Decimal; value: Decimal };
export type StockMovementRow = { itemId: number; code: string; name: string; unit: string; opening: QtyValue; received: QtyValue; sold: QtyValue; returned: QtyValue; adjusted: QtyValue; closing: QtyValue };

/**
 * Stock movement for a period (حركة المخزون), per product: what was in stock at the start, what came
 * in, went out on invoices, came back on credit notes and was corrected by counts, and what was left
 * at the end. Quantities and their cost in EGP, from the batches' movements.
 */
export async function stockMovements(from: Date, to: Date): Promise<{ rows: StockMovementRow[]; total: Omit<StockMovementRow, "itemId" | "code" | "name" | "unit"> }> {
  const moves = await db.stockMove.findMany({ where: { date: { lte: to } }, include: { lot: { include: { item: true } } } });
  const zero = () => ({ qty: new Decimal(0), value: new Decimal(0) });
  const blank = () => ({ opening: zero(), received: zero(), sold: zero(), returned: zero(), adjusted: zero(), closing: zero() });
  const rows = new Map<number, StockMovementRow>();
  const total = blank();
  const add = (b: QtyValue, qty: Decimal, value: Decimal) => {
    b.qty = b.qty.plus(qty);
    b.value = b.value.plus(value);
  };
  for (const m of moves) {
    const it = m.lot.item;
    let row = rows.get(it.id);
    if (!row) rows.set(it.id, (row = { itemId: it.id, code: it.code, name: it.name, unit: it.unit, ...blank() }));
    const qty = dec(m.qty);
    const value = qty.times(dec(m.unitCostEgp)).toDecimalPlaces(2);
    const bucket = m.date < from ? "opening" : m.kind === "SALE" ? "sold" : m.kind === "RETURN" ? "returned" : m.kind === "ADJUSTMENT" ? "adjusted" : "received";
    // Out is shown as a positive quantity going out.
    const sign = bucket === "sold" ? -1 : 1;
    add(row[bucket], qty.times(sign), value.times(sign));
    add(total[bucket], qty.times(sign), value.times(sign));
    add(row.closing, qty, value);
    add(total.closing, qty, value);
  }
  const list = [...rows.values()].filter((r) => [r.opening, r.received, r.sold, r.returned, r.adjusted, r.closing].some((b) => !b.qty.isZero() || !b.value.isZero())).sort((a, b) => a.name.localeCompare(b.name));
  return { rows: list, total };
}

export async function expiringLots(days: number) {
  return db.lot.findMany({
    where: { qtyOnHand: { gt: 0 }, expiryDate: { not: null, lte: addDays(today(), days) } },
    include: { item: true },
    orderBy: { expiryDate: "asc" },
  });
}

export const BEST_SELLER_SORTS = ["amount", "margin", "qty"] as const;
export type BestSellerSort = (typeof BEST_SELLER_SORTS)[number];
export const bestSellerSort = (v: unknown): BestSellerSort => (BEST_SELLER_SORTS.includes(v as BestSellerSort) ? (v as BestSellerSort) : "amount");

/** The top products this month by sales amount, margin earned (EGP) or quantity sold. */
export function bestSellers(rows: MarginRow[], by: BestSellerSort, take = 5): MarginRow[] {
  const value = (r: MarginRow) => (by === "margin" ? r.margin : by === "qty" ? r.qty : r.revenue);
  return [...rows].sort((a, b) => value(b).comparedTo(value(a)) || b.revenue.comparedTo(a.revenue)).slice(0, take);
}

export async function dashboardStats() {
  const now = today();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [stock, month, openShipments, expiring, recentInvoices] = await Promise.all([
    stockSummary(),
    marginReport(monthStart, now, "item"),
    db.shipment.findMany({ where: { status: { not: "RECEIVED" } }, include: { supplier: true }, orderBy: [{ eta: "asc" }, { id: "asc" }] }),
    expiringLots(90),
    db.invoice.findMany({ where: { status: "POSTED" }, include: { customer: true, lines: true }, orderBy: [{ date: "desc" }, { id: "desc" }], take: 6 }),
  ]);
  return {
    stockValue: stock.reduce((s, r) => s.plus(r.value), new Decimal(0)),
    salesThisMonth: month.total.revenue,
    marginThisMonth: month.total.margin,
    marginPctThisMonth: month.total.marginPct,
    // Every product sold this month; the dashboard ranks them by sales, margin or quantity.
    monthItems: month.rows,
    openShipments,
    expiring,
    recentInvoices,
  };
}
