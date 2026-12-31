import Decimal from "decimal.js";
import type { T } from "@/i18n/core";
import { db } from "@/lib/db";
import { parseInputDate, toInputDate, today } from "@/lib/dates";
import { AGE_BUCKETS } from "@/lib/ledger";
import { customerAccounts, supplierAccounts } from "@/lib/services/accounts";
import { lowStock } from "@/lib/services/alerts";
import { accountLedgers } from "@/lib/services/banking";
import { generalLedger } from "@/lib/services/gl";
import { productHistory } from "@/lib/services/product";
import { vatReturn, type VatKind, type VatRow } from "@/lib/services/vat";
import { months, profitAndLoss } from "@/lib/services/profit";
import {
  CUSTOMER_SORTS,
  customerRanking,
  dailyBudget,
  productMovement,
  safetyStock,
  SUPPLIER_SORTS,
  supplierRanking,
  type CustomerSort,
  type Movement,
  type ProductMovementRow,
  type SupplierSort,
} from "@/lib/services/rankings";
import { expiringLots, marginReport, type MarginGroup } from "@/lib/services/reports";
import { withoutMoney, type Report, type Section, type Value } from "./table";
import { batchName } from "@/lib/services/batches";

/**
 * Every report that can be downloaded, built from the same services as the page it sits on.
 * The query string is the page's own, so the download matches what is on screen.
 */

type Build = (q: URLSearchParams, t: T) => Promise<Report>;

export const MOVEMENT_LABEL: Record<Movement, string> = { fast: "Fast moving", medium: "Medium moving", slow: "Slow moving", none: "Not moving" };
/** What each movement means, for the explanation beside the filter. */
export const MOVEMENT_MEANING: Record<Movement, string> = {
  fast: "The best sellers that together make the first 80% of sales value over the last 12 months.",
  medium: "The next 15% of sales value, from 80% to 95%. They sell, but much less than the fast ones.",
  slow: "The last 5% of sales value: sold now and then, in small amounts.",
  none: "Nothing sold in the last 6 months.",
};
export const MOVEMENTS: Movement[] = ["fast", "medium", "slow", "none"];
export const EXPIRY_WINDOWS = [30, 90, 180, 365];
export const MARGIN_GROUPS: { key: MarginGroup; label: string }[] = [
  { key: "item", label: "Product" },
  { key: "customer", label: "Customer" },
  { key: "shipment", label: "Shipment" },
  { key: "lot", label: "Batch" },
];

export function dateParam(v: unknown, fallback: Date) {
  try {
    return parseInputDate(typeof v === "string" ? v : "") ?? fallback;
  } catch {
    return fallback;
  }
}

export const customerSort = (v: unknown): CustomerSort => (CUSTOMER_SORTS.includes(v as CustomerSort) ? (v as CustomerSort) : "sales");
export const supplierSort = (v: unknown): SupplierSort => (SUPPLIER_SORTS.includes(v as SupplierSort) ? (v as SupplierSort) : "purchases");
export const monthsLabel = (t: T, n: number) => (n === 1 ? t("1 month") : t("{n} months", { n }));
/** The product list's columns that sort it. Numbers start biggest first, words A to Z. */
export const PRODUCT_SORTS = ["code", "name", "cas", "movement", "qty", "revenue", "rate", "lastSale", "stock"] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];
const TEXT_SORTS: ProductSort[] = ["code", "name", "cas", "movement"];
export const productSort = (v: unknown): ProductSort => (PRODUCT_SORTS.includes(v as ProductSort) ? (v as ProductSort) : "name");
export const defaultDir = (sort: ProductSort): "asc" | "desc" => (TEXT_SORTS.includes(sort) ? "asc" : "desc");
export const productDir = (v: unknown, sort: ProductSort): "asc" | "desc" => (v === "asc" || v === "desc" ? v : defaultDir(sort));
export const movementFilter = (v: unknown): Movement | null => (MOVEMENTS.includes(v as Movement) ? (v as Movement) : null);

const codeNumber = (code: string) => {
  const m = /^(.*?)(\d+)$/.exec(code);
  return m ? [m[1].toUpperCase(), Number(m[2])] as const : [code.toUpperCase(), -1] as const;
};
const byCode = (a: string, b: string) => {
  const [pa, na] = codeNumber(a);
  const [pb, nb] = codeNumber(b);
  return pa.localeCompare(pb) || na - nb;
};

/**
 * Search, filter by movement and sort the product list, the same on screen and in the export.
 * An empty value (no CAS, never sold) goes last whichever way the column sorts.
 */
export function listProducts(rows: ProductMovementRow[], q: URLSearchParams | Record<string, unknown>) {
  const get = (k: string) => (q instanceof URLSearchParams ? q.get(k) : q[k]);
  const search = String(get("q") ?? "").trim().toLowerCase();
  const sort = productSort(get("sort"));
  const dir = productDir(get("dir"), sort);
  const movement = movementFilter(get("m"));
  let list = search ? rows.filter((r) => [r.name, r.publicName ?? "", r.otherNames ?? "", r.code, r.cas ?? "", r.brand ?? "", r.modelNo ?? ""].some((s) => s.toLowerCase().includes(search))) : rows;
  const counts = list.reduce((c, r) => ({ ...c, [r.movement]: (c[r.movement] ?? 0) + 1 }), {} as Partial<Record<Movement, number>>);
  if (movement) list = list.filter((r) => r.movement === movement);

  type Key = string | number | null;
  const key = (r: ProductMovementRow): Key => {
    switch (sort) {
      case "code": return r.code;
      case "name": return r.name;
      case "cas": return r.cas || [r.brand, r.modelNo].filter(Boolean).join(" ") || null;
      case "movement": return r.rank;
      case "qty": return r.qty.isZero() ? null : r.qty.toNumber();
      case "revenue": return r.revenue.isZero() ? null : r.revenue.toNumber();
      case "rate": return r.monthlyRate.isZero() ? null : r.monthlyRate.toNumber();
      case "lastSale": return r.lastSale?.getTime() ?? null;
      case "stock": return r.onHand.toNumber();
    }
  };
  // Movement sorts by rank, so A to Z puts the best seller (rank 1) first.
  const sign = dir === "desc" ? -1 : 1;
  const compare = (a: ProductMovementRow, b: ProductMovementRow) => {
    const ka = key(a);
    const kb = key(b);
    if (ka === null || kb === null) return ka === kb ? 0 : ka === null ? 1 : -1;
    const c = sort === "code" ? byCode(String(ka), String(kb)) : typeof ka === "number" ? ka - (kb as number) : String(ka).localeCompare(String(kb));
    return sign * c;
  };
  list = [...list].sort((a, b) => compare(a, b) || a.name.localeCompare(b.name));
  return { rows: list, sort, dir, movement, counts };
}

const stamp = (t: T) => t("As of {date}", { date: t.date(today()) });
const neg = (v: Decimal) => v.neg();

const dashboard: Build = async (_, t) => {
  const b = await dailyBudget();
  return {
    title: t("Daily budget"),
    subtitle: stamp(t),
    file: "daily-budget",
    sections: [
      {
        title: t("Profit"),
        columns: [{ title: t("Period") }, { title: t("Sales (EGP)"), kind: "money" }, { title: t("Gross profit (EGP)"), kind: "money" }, { title: t("Net profit (EGP)"), kind: "money" }, { title: t("Net margin"), kind: "pct" }],
        rows: b.periods.map((p) => [t(p.label), p.sales, p.grossProfit, p.netProfit, p.netMargin]),
      },
      {
        title: t("Cash and banks"),
        columns: [{ title: t("Account") }, { title: t("Type") }, { title: t("Currency") }, { title: t("Balance"), kind: "money" }, { title: t("Rate"), kind: "qty" }, { title: t("Balance (EGP)"), kind: "money" }],
        rows: b.cash.rows.map((r) => [r.name, t(r.kind === "BANK" ? "Bank" : "Cash"), r.currency, r.balance, r.currency === "EGP" ? null : r.rate, r.egp]),
        total: [t("Total"), "", "", null, null, b.cash.total],
      },
      {
        title: t("What the business holds"),
        columns: [{ title: "" }, { title: "EGP", kind: "money" }],
        rows: [
          [t("Cash and banks"), b.cash.total],
          [t("Stock at landed cost"), b.stockValue],
          [t("Customers owe you"), b.receivable],
          [t("You owe suppliers"), neg(b.payable)],
        ],
        total: [t("Net position"), b.net],
        note: t("Foreign currency at the latest shipment rate."),
      },
    ],
  };
};

const products: Build = async (q, t) => {
  const { rows } = listProducts(await productMovement(), q);
  return {
    title: t("Products by movement"),
    subtitle: `${t("Last 12 months")} · ${stamp(t)}`,
    file: "products-by-movement",
    sections: [
      {
        columns: [
          { title: "#", kind: "int" }, { title: t("Code") }, { title: t("Product") }, { title: t("Public name") }, { title: t("Other names") }, { title: "CAS" }, { title: t("EGS code") }, { title: t("Movement") },
          { title: t("Qty sold"), kind: "qty" }, { title: t("Unit") }, { title: t("Sales (EGP)"), kind: "money0" }, { title: t("Share of sales"), kind: "pct", money: true },
          { title: t("Invoices"), kind: "int" }, { title: t("Sold per month"), kind: "qty" }, { title: t("Last sale") }, { title: t("In stock"), kind: "qty" }, { title: t("Months of stock"), kind: "qty" },
        ],
        rows: rows.map((r) => [r.rank, r.code, r.name, r.publicName, r.otherNames?.split("\n").join("; ") ?? null, r.cas, r.egsCode, t(MOVEMENT_LABEL[r.movement]), r.qty, t(r.unit), r.revenue, r.share, r.invoices, r.monthlyRate, r.lastSale, r.onHand, r.coverMonths?.toDecimalPlaces(1) ?? null]),
      },
    ],
  };
};

const lowStockReport: Build = async (_, t) => {
  const [low, movement] = await Promise.all([lowStock(), productMovement()]);
  const safety = safetyStock(movement);
  return {
    title: t("Low stock"),
    subtitle: stamp(t),
    file: "low-stock",
    sections: [
      {
        title: t("Below the alert level"),
        columns: [{ title: t("Code") }, { title: t("Product") }, { title: t("Unit") }, { title: t("On hand"), kind: "qty" }, { title: t("Alert level"), kind: "qty" }, { title: t("Ordered or on the way"), kind: "qty" }, { title: t("Still to order"), kind: "qty" }],
        rows: low.map((r) => [r.code, r.name, t(r.unit), r.onHand, r.minQty, r.coming, r.short]),
      },
      {
        title: t("Safety stock"),
        columns: [
          { title: t("Code") }, { title: t("Product") }, { title: t("Unit") }, { title: t("Sold per month"), kind: "qty" }, { title: t("On hand"), kind: "qty" },
          { title: t("Ordered or on the way"), kind: "qty" }, { title: t("Months of stock"), kind: "qty" },
          ...[1, 2, 3].flatMap((n) => [{ title: t("Need for {period}", { period: monthsLabel(t, n) }), kind: "qty" as const }, { title: t("Order for {period}", { period: monthsLabel(t, n) }), kind: "qty" as const }]),
        ],
        rows: safety.map((r) => [r.code, r.name, t(r.unit), r.monthlyRate, r.onHand, r.onOrder, r.coverMonths?.toDecimalPlaces(1) ?? null, ...r.periods.flatMap((p) => [p.need, p.short])]),
        note: t("Sold per month is the average of the last six months."),
      },
    ],
  };
};

const customers: Build = async (q, t) => {
  const rows = await customerRanking(customerSort(q.get("sort")));
  return {
    title: t("Customers ranked"),
    subtitle: `${t("Sales over the last 12 months, balances today")} · ${stamp(t)}`,
    file: "customers-ranked",
    sections: [
      {
        columns: [
          { title: "#", kind: "int" }, { title: t("Customer") }, { title: t("Sales (EGP)"), kind: "money0" }, { title: t("Share of sales"), kind: "pct", money: true }, { title: t("Margin (EGP)"), kind: "money0" },
          { title: t("Margin %"), kind: "pct", money: true }, { title: t("Invoices"), kind: "int" }, { title: t("Last invoice") }, { title: t("Balance (EGP)"), kind: "money0" }, { title: t("Overdue (EGP)"), kind: "money0" },
        ],
        rows: rows.map((r, i) => [i + 1, r.name, r.sales, r.share, r.margin, r.marginPct, r.invoices, r.lastInvoice, r.balance, r.overdue]),
        total: [null, t("Total"), sum(rows, "sales"), null, sum(rows, "margin"), null, rows.reduce((s, r) => s + r.invoices, 0), null, sum(rows, "balance"), sum(rows, "overdue")],
      },
    ],
  };
};

const suppliers: Build = async (q, t) => {
  const rows = await supplierRanking(supplierSort(q.get("sort")));
  return {
    title: t("Suppliers ranked"),
    subtitle: `${t("Purchases over the last 12 months, balances today")} · ${stamp(t)}`,
    file: "suppliers-ranked",
    sections: [
      {
        columns: [
          { title: "#", kind: "int" }, { title: t("Supplier") }, { title: t("Country") }, { title: t("Purchases (EGP)"), kind: "money0" }, { title: t("Share of purchases"), kind: "pct", money: true },
          { title: t("Shipments"), kind: "int" }, { title: t("Last shipment") }, { title: t("On time"), kind: "pct" }, { title: t("Average days late"), kind: "qty" },
          { title: t("You owe"), money: true }, { title: t("You owe (EGP)"), kind: "money0" }, { title: t("Overdue (EGP)"), kind: "money0" },
        ],
        rows: rows.map((r, i) => [
          i + 1, r.name, r.country, r.purchases, r.share, r.shipments, r.lastShipment, r.onTimePct == null ? null : new Decimal(r.onTimePct), r.avgDaysLate == null ? null : new Decimal(r.avgDaysLate).toDecimalPlaces(1),
          r.balances.map((b) => `${b.currency} ${b.balance.toFixed(2)}`).join(" · "), r.balance, r.overdue,
        ]),
        total: [null, t("Total"), null, sum(rows, "purchases"), null, rows.reduce((s, r) => s + r.shipments, 0), null, null, null, null, sum(rows, "balance"), sum(rows, "overdue")],
        note: t("Foreign currency at the latest shipment rate."),
      },
    ],
  };
};

const receivables: Build = async (_, t) => {
  const all = await customerAccounts();
  const rows = all.filter((a) => !a.balance.isZero()).sort((a, b) => b.overdue.cmp(a.overdue) || b.balance.cmp(a.balance));
  return {
    title: t("Owed to you"),
    subtitle: stamp(t),
    file: "owed-to-you",
    sections: [
      {
        columns: [{ title: t("Customer") }, { title: t("Balance (EGP)"), kind: "money" }, ...AGE_BUCKETS.map((b) => ({ title: t(b), kind: "money" as const }))],
        rows: rows.map((a) => [a.customer.name, a.balance, ...a.aging]),
        total: [t("Total"), rows.reduce((s, a) => s.plus(a.balance), new Decimal(0)), ...AGE_BUCKETS.map((_, i) => rows.reduce((s, a) => s.plus(a.aging[i]), new Decimal(0)))],
      },
    ],
  };
};

const payables: Build = async (_, t) => {
  const all = await supplierAccounts();
  const rows = all
    .flatMap((s) => s.accounts.map((a) => ({ supplier: s.supplier, ...a })))
    .filter((r) => !r.balance.isZero())
    .sort((a, b) => a.currency.localeCompare(b.currency) || b.overdue.cmp(a.overdue) || b.balance.cmp(a.balance));
  return {
    title: t("You owe"),
    subtitle: stamp(t),
    file: "you-owe",
    sections: [
      {
        columns: [{ title: t("Supplier") }, { title: t("Currency") }, { title: t("Balance"), kind: "money" }, ...AGE_BUCKETS.map((b) => ({ title: t(b), kind: "money" as const }))],
        rows: rows.map((r) => [r.supplier.name, r.currency, r.balance, ...r.aging]),
      },
    ],
  };
};

const accounts: Build = async (_, t) => {
  const ledgers = await accountLedgers();
  return {
    title: t("Bank & cash"),
    subtitle: stamp(t),
    file: "bank-and-cash",
    sections: [
      {
        columns: [{ title: t("Account") }, { title: t("Type") }, { title: t("Currency") }, { title: t("Last movement") }, { title: t("Balance"), kind: "money" }, { title: t("Status") }],
        rows: ledgers.map(({ account: a, ledger, balance }) => [a.name, t(a.kind === "BANK" ? "Bank" : "Cash"), a.currency, ledger.at(-1)?.date ?? null, balance, a.active ? "" : t("Not in use")]),
      },
    ],
  };
};

const margin: Build = async (q, t) => {
  const now = today();
  const from = dateParam(q.get("from"), new Date(Date.UTC(now.getUTCFullYear(), 0, 1)));
  const to = dateParam(q.get("to"), now);
  const group = MARGIN_GROUPS.find((g) => g.key === q.get("by")) ?? MARGIN_GROUPS[0];
  const { rows, total } = await marginReport(from, to, group.key);
  return {
    title: t("Margins"),
    subtitle: `${t.date(from)} ${t("to")} ${t.date(to)}`,
    file: `margins-${toInputDate(from)}-${toInputDate(to)}`,
    sections: [
      {
        columns: [{ title: t(group.label) }, { title: "" }, { title: t("Qty sold"), kind: "qty" }, { title: t("Sales (EGP)"), kind: "money" }, { title: t("Cost (EGP)"), kind: "money" }, { title: t("Margin (EGP)"), kind: "money" }, { title: t("Margin %"), kind: "pct" }],
        rows: rows.map((r) => [r.key === "opening" || r.key === "allowances" ? t(r.label) : r.label, r.sub ?? "", r.qty, r.revenue, r.cost, r.margin, r.marginPct]),
        total: [t("Total"), "", total.qty, total.revenue, total.cost, total.margin, total.marginPct],
      },
    ],
  };
};

type Part = "revenue" | "costOfSales" | "selling" | "admin" | "otherIncome" | "finance" | "incomeTax";

const profit: Build = async (q, t) => {
  const now = today();
  const from = dateParam(q.get("from"), new Date(Date.UTC(now.getUTCFullYear(), 0, 1)));
  const to = dateParam(q.get("to"), now);
  const gl = await generalLedger();
  const total = profitAndLoss(gl, from, to);
  const allMonths = months(from, to);
  const byMonth = allMonths.length > 1 ? allMonths.map((p) => profitAndLoss(gl, p.from, p.to)) : [];
  const first = byMonth.findIndex((p) => [p.revenue, p.costOfSales, p.selling, p.admin, p.finance, p.otherIncome].some((x) => x.lines.length));
  const cols = first < 0 ? [] : byMonth.slice(first);
  const periods = first < 0 ? [] : allMonths.slice(first);
  type PL = typeof total;
  const rows: Value[][] = [];
  const row = (label: string, get: (p: PL) => Decimal) => rows.push([label, ...cols.map(get), get(total)]);
  const section = (label: string, part: Part, cost = false) => {
    const sign = (v: Decimal) => (cost ? v.neg() : v);
    const lines = total[part].lines;
    if (lines.length > 1) {
      for (const l of lines) row(`   ${l.account.code} ${t(l.account.name)}`, (p) => sign(p[part].lines.find((x) => x.account.code === l.account.code)?.amount ?? new Decimal(0)));
    }
    row(t(label), (p) => sign(p[part].total));
  };
  section("Sales (before VAT)", "revenue");
  section("Cost of sales", "costOfSales", true);
  row(t("Gross profit"), (p) => p.grossProfit);
  section("Selling and distribution expenses", "selling", true);
  section("General and administrative expenses", "admin", true);
  if (total.otherIncome.lines.length) section("Other income", "otherIncome");
  row(t("Operating profit"), (p) => p.operatingProfit);
  section("Finance costs", "finance", true);
  row(t("Profit before tax"), (p) => p.profitBeforeTax);
  if (total.incomeTax.lines.length) {
    section("Income tax", "incomeTax", true);
    row(t("Profit after tax"), (p) => p.netProfit);
  }
  const marginRow: Value[] = [t("Net margin"), ...cols.map((c) => `${c.netMargin.toFixed(1)}%`), `${total.netMargin.toFixed(1)}%`];
  return {
    title: t("Profit and loss"),
    subtitle: `${t.date(from)} ${t("to")} ${t.date(to)} · EGP`,
    file: `profit-and-loss-${toInputDate(from)}-${toInputDate(to)}`,
    sections: [{ columns: [{ title: "" }, ...periods.map((p) => ({ title: t.date(p.from).slice(3), kind: "money" as const })), { title: t("Total"), kind: "money" }], rows: [...rows, marginRow] }],
  };
};

const expiry: Build = async (q, t) => {
  const days = EXPIRY_WINDOWS.includes(Number(q.get("days"))) ? Number(q.get("days")) : 90;
  const lots = await expiringLots(days);
  const now = today();
  return {
    title: t("Expiring batches"),
    subtitle: `${t("{n} days", { n: days })} · ${stamp(t)}`,
    file: `expiring-batches-${days}-days`,
    sections: [
      {
        columns: [{ title: t("Batch") }, { title: t("Product") }, { title: t("Expiry") }, { title: t("Days left"), kind: "int" }, { title: t("On hand"), kind: "qty" }, { title: t("Unit") }, { title: t("Value (EGP)"), kind: "money" }],
        rows: lots.map((l) => [batchName(l), l.item.name, l.expiryDate, Math.round((l.expiryDate!.getTime() - now.getTime()) / 86_400_000), l.qtyOnHand.toString(), t(l.item.unit), new Decimal(l.qtyOnHand.toString()).times(l.unitCostEgp.toString())]),
      },
    ],
  };
};

export const VAT_KIND_LABEL: Record<VatKind, string> = { invoice: "Invoice", credit: "Credit note", purchase: "Local purchase", import: "Import VAT", expense: "Expense", asset: "Fixed asset", other: "Journal entry" };

/** The month's VAT return, "month" as "2026-12"; this month when not given. */
const vat: Build = async (q, t) => {
  const now = today();
  const m = /^(\d{4})-(\d{2})$/.exec(q.get("month") ?? "");
  const y = m ? Number(m[1]) : now.getUTCFullYear();
  const i = m ? Number(m[2]) - 1 : now.getUTCMonth();
  const from = new Date(Date.UTC(y, i, 1));
  const to = new Date(Date.UTC(y, i + 1, 0));
  const r = vatReturn(await generalLedger(), from, to);
  const columns = [{ title: t("Date") }, { title: t("Document") }, { title: t("Type") }, { title: t("Details") }, { title: t("Amount before VAT"), kind: "money" as const }, { title: t("VAT"), kind: "money" as const }];
  const rows = (list: VatRow[]) => list.map((row) => [row.date, row.ref, t(VAT_KIND_LABEL[row.kind]), row.memo, row.base, row.vat]);
  const owed = (v: Decimal) => (v.gte(0) ? t("To pay") : t("In credit"));
  return {
    title: t("Monthly VAT"),
    subtitle: `${t.date(from)} ${t("to")} ${t.date(to)} · EGP`,
    file: `vat-${y}-${String(i + 1).padStart(2, "0")}`,
    sections: [
      {
        title: t("Summary"),
        columns: [{ title: "" }, { title: "EGP", kind: "money" }, { title: "" }],
        rows: [
          [t("VAT on sales"), r.outputVat, ""],
          [t("VAT paid on purchases"), r.inputVat, ""],
          [t("This month's VAT"), r.net.abs(), owed(r.net)],
          [t("From earlier months"), r.opening.abs(), owed(r.opening)],
          ...r.other.map((o) => [`${o.ref} · ${o.memo}`, o.vat, ""]),
          [t("At the end of the month"), r.closing.abs(), owed(r.closing)],
        ],
      },
      { title: t("VAT on sales"), columns, rows: rows(r.sales), total: [t("Total"), "", "", "", r.salesBase, r.outputVat] },
      { title: t("VAT paid on purchases"), columns, rows: rows(r.purchases), total: [t("Total"), "", "", "", null, r.inputVat] },
    ],
  };
};

const TYPE_LABEL: Record<string, string> = { OPENING: "Opening stock", RECEIPT: "Purchase", SALE: "Sale", ADJUSTMENT: "Stock count", RETURN: "Return" };

const productMoves: Build = async (q, t) => {
  const item = await db.item.findUnique({ where: { id: Number(q.get("id")) || 0 } });
  if (!item) throw new Error("Not found");
  const rows = await productHistory(item.id);
  return {
    title: `${item.name} · ${t("Movements")}`,
    subtitle: `${item.code}${item.casNumber ? ` · CAS ${item.casNumber}` : ""} · ${stamp(t)}`,
    file: `${item.code}-movements`,
    sections: [
      {
        columns: [
          { title: t("Date") }, { title: t("Type") }, { title: t("Document") }, { title: t("Customer") }, { title: t("Supplier") }, { title: t("In"), kind: "qty" }, { title: t("Out"), kind: "qty" },
          { title: t("Price (EGP)"), kind: "money" }, { title: t("Balance ({unit})", { unit: t(item.unit) }), kind: "qty" }, { title: t("Average cost"), kind: "money" }, { title: t("Stock value"), kind: "money" },
        ],
        rows: rows.map((r) => [r.date, t(TYPE_LABEL[r.type] ?? r.type), r.doc?.label ?? "", r.party?.name ?? r.note ?? "", r.suppliers.map((x) => x.name).join(", "), r.qtyIn.isZero() ? null : r.qtyIn, r.qtyOut.isZero() ? null : r.qtyOut, r.price, r.balance, r.avgCost, r.value]),
      },
    ],
  };
};

function sum<R>(rows: R[], key: keyof R) {
  return rows.reduce((s, r) => s.plus(r[key] as Decimal), new Decimal(0));
}

export const REPORTS: Record<string, Build> = {
  dashboard,
  products,
  "low-stock": lowStockReport,
  customers,
  suppliers,
  receivables,
  payables,
  accounts,
  margin,
  profit,
  expiry,
  "product-moves": productMoves,
  vat,
};

/** Reports whose order is itself a ranking by money: a role that hides money gets them in plain order. */
const MONEY_SORTS: Record<string, string[]> = { products: ["revenue"], customers: ["sales", "margin", "balance", "overdue"], suppliers: ["purchases", "balance", "overdue"] };

/**
 * A report by name. `money` false (a role that hides money) takes out every column of money, and ranks
 * customers, suppliers and products by name instead of by an amount.
 */
export async function buildReport(name: string, q: URLSearchParams, t: T, { money = true }: { money?: boolean } = {}): Promise<Report | null> {
  const build = REPORTS[name];
  if (!build) return null;
  if (money) return build(q, t);
  const plain = new URLSearchParams(q);
  if (name === "customers" || name === "suppliers") plain.set("sort", "name");
  else if (MONEY_SORTS[name]?.includes(plain.get("sort") ?? "")) plain.delete("sort");
  return withoutMoney(await build(plain, t));
}

export type { Section };
