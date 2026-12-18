import Decimal from "decimal.js";
import { db } from "@/lib/db";
import { addDays, parseInputDate, today } from "@/lib/dates";
import { AGE_BUCKETS } from "@/lib/ledger";
import { customerAccounts, supplierAccounts } from "@/lib/services/accounts";
import { lowStock } from "@/lib/services/alerts";
import { chequesDue } from "@/lib/services/cheques";
import { findAnything } from "@/lib/services/find";
import { priceHints } from "@/lib/services/price-history";
import { loadProfitAndLoss, months } from "@/lib/services/profit";
import { cashPosition, CUSTOMER_SORTS, customerRanking, dailyBudget, productMovement, safetyStock, SUPPLIER_SORTS, supplierRanking, type CustomerSort, type SupplierSort } from "@/lib/services/rankings";
import { expiringLots, marginReport, type MarginGroup } from "@/lib/services/reports";
import { stillToBuy, supplyGap } from "@/lib/services/requests";
import { runSql } from "@/lib/services/sql-console";
import { UserError } from "@/lib/services/errors";
import type { JsonSchema, VioTool } from "./adapter";

/**
 * What Ask Vio can look at. Every tool reads through the same calculations the screens use, so its
 * figures match what the owner sees, and none of them can change anything.
 */

/** Amounts as plain numbers (two decimals), dates as 2026-12-18, so results are short and easy to read. */
export function plain(v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (Decimal.isDecimal(v) || (typeof v === "object" && (v as object).constructor?.name === "Decimal")) return Math.round(Number(v.toString()) * 100) / 100;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (Array.isArray(v)) return v.map(plain);
  if (typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

const obj = (properties: Record<string, unknown> = {}, required: string[] = []): JsonSchema => ({ type: "object", properties, required, additionalProperties: false });
const limitProp = { type: "integer", description: "Most rows to return (default 25, at most 200)." };
const dateProp = (what: string) => ({ type: "string", description: `${what}, as YYYY-MM-DD.` });

const num = (v: unknown, fallback: number, max = 200) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback;
};
const day = (v: unknown, fallback: Date) => {
  if (typeof v !== "string" || !v.trim()) return fallback;
  try {
    return parseInputDate(v.trim()) ?? fallback;
  } catch {
    throw new UserError(`"${v}" is not a date. Use YYYY-MM-DD.`);
  }
};
const oneOf = <T extends string>(v: unknown, options: readonly T[], fallback: T): T => (options.includes(v as T) ? (v as T) : fallback);
const yearAgo = () => addDays(today(), -365);

// Tables Vio never reads with SQL: sign-in details, tax authority secrets, the system's own logs, its own records, and stored files.
export const HIDDEN_TABLES = ["User", "EtaSettings", "SqlLog", "ErrorLog", "SystemEvent", "VioConversation", "VioMessage", "VioUsage", "VioBriefing", "ShipmentDocument", "_prisma_migrations"];

/** Why Vio may not run this SQL, or null when it may. */
export function sqlRefusal(sql: string): string | null {
  const hidden = HIDDEN_TABLES.find((t) => new RegExp(`(^|[^A-Za-z0-9_])"?${t}"?([^A-Za-z0-9_]|$)`, "i").test(sql));
  if (hidden) return `The ${hidden} table is private and can't be read from Ask Vio.`;
  if (/\b(pg_|sqlite_|information_schema)\w*/i.test(sql)) return "System tables can't be read from Ask Vio.";
  return null;
}

export function vioTools(user: { id: number; name: string }): VioTool[] {
  return [
    {
      name: "business_snapshot",
      description: "Today's position: net profit today, this month and this year, cash and bank balances, stock value at landed cost, what customers owe, what is owed to suppliers (EGP), and the net position.",
      input: obj(),
      run: async () => {
        const b = await dailyBudget();
        return plain({ periods: b.periods.map(({ key, sales, grossProfit, netProfit, netMargin }) => ({ key, sales, grossProfit, netProfit, netMarginPct: netMargin })), cash: b.cash.total, stockValue: b.stockValue, receivable: b.receivable, payable: b.payable, net: b.net });
      },
    },
    {
      name: "profit_and_loss",
      description: "Profit and loss from the general ledger for a period, month by month: sales, cost of sales, gross profit, selling, admin and finance expenses with their main lines, and net profit. Defaults to the last 12 months.",
      input: obj({ from: dateProp("First day"), to: dateProp("Last day") }),
      run: async (i) => {
        const to = day(i.to, today());
        const from = day(i.from, new Date(Date.UTC(to.getUTCFullYear() - 1, to.getUTCMonth() + 1, 1)));
        const lines = (s: { lines: { account: { name: string }; amount: Decimal }[] }) => s.lines.map((l) => ({ account: l.account.name, amount: l.amount }));
        const whole = await loadProfitAndLoss(from, to);
        const byMonth = await Promise.all(
          months(from, to).map(async (m) => {
            const p = await loadProfitAndLoss(m.from, m.to);
            return { month: m.label, sales: p.revenue.total, grossProfit: p.grossProfit, expenses: p.selling.total.plus(p.admin.total).plus(p.finance.total), netProfit: p.netProfit };
          }),
        );
        return plain({
          from,
          to,
          total: { sales: whole.revenue.total, costOfSales: whole.costOfSales.total, grossProfit: whole.grossProfit, selling: lines(whole.selling), admin: lines(whole.admin), finance: lines(whole.finance), otherIncome: whole.otherIncome.total, netProfit: whole.netProfit, netMarginPct: whole.netMargin },
          byMonth,
        });
      },
    },
    {
      name: "sales_margin",
      description: "Sales, landed cost and gross margin from posted invoices for a period, grouped by product, customer, import shipment or batch, biggest sales first. Defaults to the last 12 months.",
      input: obj({ group_by: { type: "string", enum: ["item", "customer", "shipment", "lot"], description: "item means product." }, from: dateProp("First day"), to: dateProp("Last day"), sort: { type: "string", enum: ["revenue", "margin", "marginPct", "qty"] }, limit: limitProp }),
      run: async (i) => {
        const r = await marginReport(day(i.from, yearAgo()), day(i.to, today()), oneOf<MarginGroup>(i.group_by, ["item", "customer", "shipment", "lot"], "item"));
        const sort = oneOf(i.sort, ["revenue", "margin", "marginPct", "qty"] as const, "revenue");
        const rows = [...r.rows].sort((a, b) => b[sort].comparedTo(a[sort]));
        return plain({ rows: rows.slice(0, num(i.limit, 25)).map(({ label, sub, unit, qty, revenue, cost, margin, marginPct }) => ({ name: label, sub, unit, qty, revenue, cost, margin, marginPct })), total: r.total, rowsInAll: rows.length });
      },
    },
    {
      name: "product_movement",
      description:
        "Every product's last 12 months: quantity and sales, share of sales, fast/medium/slow class (fast = first 80% of sales), average sold per month, stock on hand, on order, months of cover, last sale. Use it for what sells, what doesn't and what is running out.",
      input: obj({ movement: { type: "string", enum: ["fast", "medium", "slow", "none"] }, sort: { type: "string", enum: ["revenue", "cover", "onHand", "lastSale"], description: "cover puts the products closest to running out first." }, search: { type: "string", description: "Part of a product name, code or CAS number." }, limit: limitProp }),
      run: async (i) => {
        let rows = (await productMovement()).filter((r) => r.active);
        if (i.movement) rows = rows.filter((r) => r.movement === i.movement);
        if (typeof i.search === "string" && i.search.trim()) {
          const q = i.search.trim().toLowerCase();
          rows = rows.filter((r) => `${r.name} ${r.code} ${r.cas ?? ""} ${r.otherNames ?? ""}`.toLowerCase().includes(q));
        }
        const sort = oneOf(i.sort, ["revenue", "cover", "onHand", "lastSale"] as const, "revenue");
        if (sort === "cover") rows = rows.filter((r) => r.coverMonths !== null).sort((a, b) => a.coverMonths!.comparedTo(b.coverMonths!));
        if (sort === "onHand") rows.sort((a, b) => b.onHand.comparedTo(a.onHand));
        if (sort === "lastSale") rows.sort((a, b) => (a.lastSale?.getTime() ?? 0) - (b.lastSale?.getTime() ?? 0));
        return plain({
          rows: rows.slice(0, num(i.limit, 25)).map((r) => ({ id: r.itemId, href: `/products/${r.itemId}`, name: r.name, code: r.code, cas: r.cas, unit: r.unit, qty12m: r.qty, revenue12m: r.revenue, sharePct: r.share, movement: r.movement, monthlyRate: r.monthlyRate, onHand: r.onHand, onOrder: r.onOrder, coverMonths: r.coverMonths, lastSale: r.lastSale })),
          rowsInAll: rows.length,
        });
      },
    },
    {
      name: "reorder_needs",
      description: "What to order: products below their minimum level, and products whose stock plus what is on order won't last 1, 2 or 3 months at the usual rate of sale, with the quantity short for each.",
      input: obj({ limit: limitProp }),
      run: async (i) => {
        const [low, safety] = await Promise.all([lowStock(), productMovement().then(safetyStock)]);
        return plain({
          belowMinimum: low.map((r) => ({ href: `/products/${r.itemId}`, name: r.name, unit: r.unit, onHand: r.onHand, minQty: r.minQty, coming: r.coming, short: r.short })),
          byCover: safety
            .filter((r) => r.periods.some((p) => p.short.gt(0)))
            .slice(0, num(i.limit, 25))
            .map((r) => ({ href: `/products/${r.itemId}`, name: r.name, unit: r.unit, movement: r.movement, monthlyRate: r.monthlyRate, onHand: r.onHand, onOrder: r.onOrder, coverMonths: r.coverMonths, shortFor1Month: r.periods[0]?.short, shortFor2Months: r.periods[1]?.short, shortFor3Months: r.periods[2]?.short })),
        });
      },
    },
    {
      name: "customers",
      description: "Customers ranked over the last 12 months: sales, margin, share, number of invoices, last invoice date, what they owe and how much is overdue.",
      input: obj({ sort: { type: "string", enum: [...CUSTOMER_SORTS] }, limit: limitProp }),
      run: async (i) => {
        const rows = await customerRanking(oneOf<CustomerSort>(i.sort, CUSTOMER_SORTS, "sales"));
        return plain({ rows: rows.slice(0, num(i.limit, 25)).map((r) => ({ ...r, href: `/customers/${r.id}` })), rowsInAll: rows.length });
      },
    },
    {
      name: "customer_history",
      description: "One customer's buying history: their last invoices, the products they buy most, how often they order, payment terms, credit limit and what they owe.",
      input: obj({ customer_id: { type: "integer", description: "From find or customers." } }, ["customer_id"]),
      run: async (i) => {
        const id = num(i.customer_id, 0, Number.MAX_SAFE_INTEGER);
        const customer = await db.customer.findUnique({ where: { id }, select: { id: true, name: true, paymentTermsDays: true, creditLimit: true, notes: true } });
        if (!customer) throw new UserError(`There is no customer number ${i.customer_id}.`);
        const [invoices, [account]] = await Promise.all([
          db.invoice.findMany({ where: { customerId: id, status: "POSTED" }, include: { lines: { include: { item: true } } }, orderBy: [{ date: "desc" }, { id: "desc" }], take: 60 }),
          customerAccounts({ id }),
        ]);
        const products = new Map<string, { name: string; href: string; qty: Decimal; revenue: Decimal; times: number; lastDate: Date }>();
        for (const inv of invoices) {
          for (const l of inv.lines) {
            const p = products.get(String(l.itemId)) ?? { name: l.item.name, href: `/products/${l.itemId}`, qty: new Decimal(0), revenue: new Decimal(0), times: 0, lastDate: inv.date };
            p.qty = p.qty.plus(l.qty.toString());
            p.revenue = p.revenue.plus(new Decimal(l.qty.toString()).times(l.unitPrice.toString()));
            p.times++;
            products.set(String(l.itemId), p);
          }
        }
        const dates = invoices.map((x) => x.date.getTime()).sort((a, b) => a - b);
        const gaps = dates.slice(1).map((d, k) => (d - dates[k]) / 86_400_000);
        return plain({
          customer: { ...customer, href: `/customers/${id}` },
          owes: account?.balance,
          overdue: account?.overdue,
          invoices: invoices.length,
          averageDaysBetweenOrders: gaps.length ? Math.round(gaps.reduce((s, g) => s + g, 0) / gaps.length) : null,
          lastInvoices: invoices.slice(0, 10).map((x) => ({ number: x.number, href: `/invoices/${x.id}`, date: x.date, beforeVat: x.lines.reduce((s, l) => s.plus(new Decimal(l.qty.toString()).times(l.unitPrice.toString())), new Decimal(0)) })),
          topProducts: [...products.values()].sort((a, b) => b.revenue.comparedTo(a.revenue)).slice(0, 15),
        });
      },
    },
    {
      name: "suppliers",
      description: "Suppliers ranked over the last 12 months: purchases in EGP, share, shipments, last shipment, on-time delivery record, and what is owed to them in each currency.",
      input: obj({ sort: { type: "string", enum: [...SUPPLIER_SORTS] }, limit: limitProp }),
      run: async (i) => {
        const rows = await supplierRanking(oneOf<SupplierSort>(i.sort, SUPPLIER_SORTS, "purchases"));
        return plain({ rows: rows.slice(0, num(i.limit, 25)).map((r) => ({ ...r, href: `/suppliers/${r.id}` })), rowsInAll: rows.length });
      },
    },
    {
      name: "receivables",
      description: "What each customer owes (EGP), how late it is (not due, 1–30, 31–60, 61–90, over 90 days), their payment terms and credit limit. Only customers who owe something, most overdue first.",
      input: obj({ limit: limitProp }),
      run: async (i) => {
        const rows = (await customerAccounts()).filter((a) => !a.balance.isZero()).sort((a, b) => b.overdue.comparedTo(a.overdue) || b.balance.comparedTo(a.balance));
        return plain({
          rows: rows.slice(0, num(i.limit, 25)).map((a) => ({
            href: `/customers/${a.customer.id}`,
            name: a.customer.name,
            balance: a.balance,
            overdue: a.overdue,
            aging: Object.fromEntries(AGE_BUCKETS.map((b, k) => [b, a.aging[k]])),
            paymentTermsDays: a.customer.paymentTermsDays,
            creditLimit: a.customer.creditLimit,
            overLimit: a.customer.creditLimit ? a.balance.gt(a.customer.creditLimit.toString()) : false,
          })),
          total: rows.reduce((s, a) => s.plus(Decimal.max(a.balance, 0)), new Decimal(0)),
          overdueTotal: rows.reduce((s, a) => s.plus(a.overdue), new Decimal(0)),
        });
      },
    },
    {
      name: "payables",
      description: "What is owed to each supplier, in each currency, and how late it is.",
      input: obj(),
      run: async () =>
        plain(
          (await supplierAccounts())
            .flatMap((s) => s.accounts.filter((a) => !a.balance.isZero()).map((a) => ({ href: `/suppliers/${s.supplier.id}`, name: s.supplier.name, currency: a.currency, balance: a.balance, overdue: a.overdue, aging: Object.fromEntries(AGE_BUCKETS.map((b, k) => [b, a.aging[k]])) })))
            .sort((a, b) => b.overdue.comparedTo(a.overdue)),
        ),
    },
    {
      name: "cash_and_cheques",
      description: "Every bank account and cash box with its balance (and in EGP at the latest rate), and the cheques due in the coming days, received from customers and issued to suppliers.",
      input: obj({ days: { type: "integer", description: "Cheques due within this many days (default 30)." } }),
      run: async (i) => {
        const [cash, due] = await Promise.all([cashPosition(), chequesDue(num(i.days, 30, 366))]);
        const cheque = (c: { id: number; number: string; dueDate: Date; amount: Decimal | { toString(): string }; status: string }, party: string | undefined) => ({ href: `/cheques/${c.id}`, number: c.number, party, dueDate: c.dueDate, amount: c.amount, status: c.status });
        return plain({ accounts: cash.rows, totalEgp: cash.total, missingRates: cash.missingRate, chequesToCollect: due.received.map((c) => cheque(c, c.customer?.name)), chequesToPay: due.issued.map((c) => cheque(c, c.supplier?.name)) });
      },
    },
    {
      name: "expiring_batches",
      description: "Batches in stock that expire within the given number of days (default 90), soonest first, with quantity and cost.",
      input: obj({ days: { type: "integer" } }),
      run: async (i) =>
        plain(
          (await expiringLots(num(i.days, 90, 3650))).map((l) => ({ href: `/products/${l.itemId}`, product: l.item.name, batch: l.lotNo, supplierBatch: l.supplierBatchNo, expiry: l.expiryDate, qtyOnHand: l.qtyOnHand, unit: l.item.unit, unitCostEgp: l.unitCostEgp, valueEgp: new Decimal(l.qtyOnHand.toString()).times(l.unitCostEgp.toString()) })),
        ),
    },
    {
      name: "supply_gap",
      description: "What customers asked for that VIOCHEM couldn't supply: our products we were short of (with what is free now and what is coming, and still to buy), and products we don't carry that customers keep asking for.",
      input: obj(),
      run: async () => {
        const g = await supplyGap();
        const row = (r: Awaited<ReturnType<typeof supplyGap>>["ours"][number]) => ({ name: r.name, cas: r.cas, unit: r.unit, ...(r.itemId ? { href: `/products/${r.itemId}`, free: r.free, coming: r.coming, stillToBuy: stillToBuy(r) } : {}), qtyMissing: r.qty, timesAsked: r.requests.length, customers: r.customers, lastAsked: r.lastAsked });
        return plain({ ours: g.ours.slice(0, 40).map(row), notCarried: g.local.slice(0, 40).map(row) });
      },
    },
    {
      name: "open_shipments",
      description: "Import shipments not received yet: supplier, status (ordered, in transit, at customs), order date, ETD, ETA, days late against ETA, ACID number, documents attached, value in the supplier's currency.",
      input: obj(),
      run: async () => {
        const now = today();
        const rows = await db.shipment.findMany({
          where: { status: { not: "RECEIVED" } },
          include: { supplier: true, lines: { select: { qty: true, unitPrice: true, item: { select: { name: true } } } }, documents: { select: { type: { select: { name: true } } } } },
          orderBy: [{ eta: "asc" }, { id: "asc" }],
        });
        return plain(
          rows.map((s) => ({
            href: `/shipments/${s.id}`,
            ref: s.ref,
            supplier: s.supplier.name,
            status: s.status,
            orderDate: s.orderDate,
            etd: s.etd,
            eta: s.eta,
            daysLate: s.eta && s.eta < now ? Math.round((now.getTime() - s.eta.getTime()) / 86_400_000) : 0,
            acidNumber: s.acidNumber,
            documents: s.documents.map((d) => d.type.name),
            currency: s.currency,
            value: s.lines.reduce((t, l) => t.plus(new Decimal(l.qty.toString()).times(l.unitPrice.toString())), new Decimal(0)),
            products: s.lines.map((l) => l.item.name),
          })),
        );
      },
    },
    {
      name: "open_quotes",
      description: "Quotations not yet turned into invoices (open, or confirmed by the customer), with customer, date, valid-until, days since sent and value before VAT, oldest first.",
      input: obj({ limit: limitProp }),
      run: async (i) => {
        const now = today();
        const rows = await db.quote.findMany({ where: { status: { in: ["OPEN", "CONFIRMED"] } }, include: { customer: true, lines: { include: { item: true } } }, orderBy: [{ date: "asc" }, { id: "asc" }], take: num(i.limit, 25) });
        return plain(
          rows.map((q) => ({
            href: `/quotes/${q.id}`,
            number: q.number,
            customer: q.customer.name,
            status: q.status,
            date: q.date,
            validUntil: q.validUntil,
            daysOld: Math.round((now.getTime() - q.date.getTime()) / 86_400_000),
            beforeVat: q.lines.reduce((t, l) => t.plus(new Decimal(l.qty.toString()).times(l.unitPrice.toString())), new Decimal(0)),
            products: q.lines.map((l) => l.item.name),
          })),
        );
      },
    },
    {
      name: "find",
      description: "Find customers, suppliers and products by name (in English or Arabic, any spelling), code or CAS number, or a document by its number. Gives each one's id and page.",
      input: obj({ query: { type: "string" } }, ["query"]),
      run: async (i) => (await findAnything(String(i.query ?? ""))).filter((g) => g.hits.length).map((g) => ({ group: g.title, hits: g.hits.slice(0, 8).map((h) => ({ ...h, id: Number(h.href.split("/").pop()) || null })) })),
    },
    {
      name: "price_history",
      description: "Before advising on a price: the last prices one customer paid for some products, the average price to everyone over 6 months, the last purchase price and the landed cost per unit of the newest batch.",
      input: obj({ customer_id: { type: "integer" }, product_ids: { type: "array", items: { type: "integer" }, description: "At most 20." } }, ["customer_id", "product_ids"]),
      run: async (i) => {
        const ids = (Array.isArray(i.product_ids) ? i.product_ids : []).map(Number).filter(Number.isInteger).slice(0, 20);
        const [hints, items] = await Promise.all([priceHints(ids, Number(i.customer_id)), db.item.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })]);
        return items.map((it) => ({ id: it.id, name: it.name, href: `/products/${it.id}`, ...hints.get(it.id) }));
      },
    },
    {
      name: "run_sql",
      description:
        "A read-only SQL query on the ERP database, for a question no other tool answers. Only SELECT; it runs in a transaction that is always undone. Quote table and column names in double quotes, as Prisma made them (e.g. \"Invoice\", \"customerId\"). Sign-in, tax authority, log and file tables are private. At most 200 rows come back.",
      input: obj({ sql: { type: "string" } }, ["sql"]),
      run: async (i) => {
        const sql = String(i.sql ?? "");
        const why = sqlRefusal(sql);
        if (why) throw new UserError(why);
        const r = await runSql({ sql, write: false, user: { id: user.id, name: `${user.name} (Ask Vio)` } });
        return { columns: r.columns, rows: r.rows.slice(0, 200), rowCount: r.rowCount };
      },
    },
  ];
}
