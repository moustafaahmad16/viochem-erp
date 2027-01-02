import Decimal from "decimal.js";
import type { LedgerSection, MoneyAccount } from "@prisma/client";
import { addsToCost, invoiceTotals, PROFITS_TAX, supplierBill } from "@/lib/costing";
import { dayOf, today } from "@/lib/dates";
import { db } from "@/lib/db";
import { billDate, creditReceivable, receivable } from "./accounts";
import { depreciationSchedule } from "./assets";
import { customerSettled, supplierSettled } from "./payments";
import { chargePaid } from "./shipment-costs";

/**
 * The general ledger. Every invoice, shipment, payment, expense and stock movement is turned into a
 * double-entry journal each time the books are read, so they always agree with the documents and
 * nobody has to post anything by hand. Manual journal entries add what no document records:
 * capital, loans, paying VAT to the tax authority.
 *
 * Amounts are in EGP. Money held or owed in another currency is valued at the rate it came in at,
 * and the difference when it goes out at another rate is booked as an exchange difference.
 */

const dec = (v: { toString(): string }) => new Decimal(v.toString());
const ZERO = new Decimal(0);

/** Accounts the system posts to. Their codes are in the default chart. */
export const CODES = {
  unassigned: "1190",
  customers: "1210",
  chequesIn: "1220",
  delivered: "1240",
  stock: "1310",
  transit: "1320",
  vatIn: "1410",
  whtByCustomers: "1430",
  /** Commercial and industrial profits tax (أ.ت.ص) withheld at customs on imports: debit balance, set against income tax. */
  profitsTaxWithheld: "1460",
  /** Added by VIOCHEM: money sent ahead to customs brokers, one sub-account each. Shipment costs can be paid from them. */
  brokerAdvances: "1450",
  fixedAssets: "1510",
  depreciationToDate: "1520",
  suppliers: "2110",
  chequesOut: "2120",
  importCostsOwed: "2130",
  customerAdvances: "2150",
  vatOut: "2210",
  whtPayable: "2220",
  retained: "3200",
  opening: "3900",
  sales: "4100",
  returns: "4110",
  salesNonTaxed: "4120",
  assetSales: "4910",
  cogs: "5100",
  countDiff: "5200",
  depreciation: "6219",
  otherExpense: "6220",
  writtenOff: "6221",
  fx: "6350",
} as const;

export const SECTIONS: Record<LedgerSection, { label: string; debitNormal: boolean; statement: "balance" | "income" }> = {
  CURRENT_ASSETS: { label: "Current assets", debitNormal: true, statement: "balance" },
  FIXED_ASSETS: { label: "Fixed assets", debitNormal: true, statement: "balance" },
  CURRENT_LIABILITIES: { label: "Current liabilities", debitNormal: false, statement: "balance" },
  LONG_TERM_LIABILITIES: { label: "Long-term liabilities", debitNormal: false, statement: "balance" },
  EQUITY: { label: "Equity", debitNormal: false, statement: "balance" },
  REVENUE: { label: "Revenue", debitNormal: false, statement: "income" },
  COST_OF_SALES: { label: "Cost of sales", debitNormal: true, statement: "income" },
  SELLING: { label: "Selling and distribution", debitNormal: true, statement: "income" },
  ADMIN: { label: "General and administrative", debitNormal: true, statement: "income" },
  FINANCE: { label: "Finance costs", debitNormal: true, statement: "income" },
  OTHER_INCOME: { label: "Other income", debitNormal: false, statement: "income" },
  INCOME_TAX: { label: "Income tax", debitNormal: true, statement: "income" },
};

export const EXPENSE_SECTIONS: LedgerSection[] = ["SELLING", "ADMIN", "FINANCE"];

export type GlAccount = {
  code: string;
  name: string;
  section: LedgerSection;
  /** Kept from documents: no manual entries. */
  system: boolean;
  active: boolean;
  ledgerAccountId?: number;
  moneyAccountId?: number;
  currency?: string;
  /** The account this one sits under, for sub-accounts. */
  parentCode?: string;
};

export type RolledLine = { account: GlAccount; amount: Decimal; children: { account: GlAccount; amount: Decimal }[] };

/**
 * Accounts with sub-accounts under them: each parent carries its own amount plus everything under
 * it, with its sub-accounts listed beneath. Lines that come to nothing are left out.
 */
export function rollUp(accounts: GlAccount[], amountOf: (a: GlAccount) => Decimal): RolledLine[] {
  const known = new Set(accounts.map((a) => a.code));
  const out: RolledLine[] = [];
  const byCode = new Map<string, RolledLine>();
  for (const a of accounts.filter((x) => !x.parentCode || !known.has(x.parentCode))) {
    const line = { account: a, amount: amountOf(a), children: [] };
    byCode.set(a.code, line);
    out.push(line);
  }
  for (const a of accounts.filter((x) => x.parentCode && known.has(x.parentCode))) {
    const parent = byCode.get(a.parentCode!)!;
    const amount = amountOf(a);
    parent.amount = parent.amount.plus(amount);
    if (!amount.isZero()) parent.children.push({ account: a, amount });
  }
  return out.filter((l) => !l.amount.isZero() || l.children.length);
}

export type GlLine = { code: string; debit: Decimal; credit: Decimal; memo?: string };
/**
 * kind "closing": the year-end entry that closes income and expense accounts into retained earnings.
 * kind "carry": the balance sheet accounts closed at year end and opened again the next day. The two
 * cancel out and are shown for the record only; balances carry forward without them.
 */
export type GlEntry = {
  date: Date;
  ref: string;
  href?: string;
  memo: string;
  manualId?: number;
  kind?: "closing" | "carry";
  // A local supplier's invoice, with its VAT: the VAT return lists it as a purchase, not as import VAT.
  localPurchase?: true;
  lines: GlLine[];
};

/** The code a bank account or cash box has in the chart: 1110-xx for cash, 1120-xx for banks. */
export const moneyCode = (a: Pick<MoneyAccount, "id" | "kind">) => `${a.kind === "CASH" ? "1110" : "1120"}-${String(a.id).padStart(2, "0")}`;

/**
 * Foreign currency held or owed, valued in EGP. What adds to a balance is valued at its own rate;
 * what reduces it is valued at the average rate of the balance, so the gain or loss shows up
 * as the difference against the rate actually used.
 */
export class Positions {
  private held = new Map<string, { qty: Decimal; value: Decimal }>();

  /** Move `amount` (debit positive) and return its EGP value. */
  move(key: string, amount: Decimal, rate: Decimal): Decimal {
    const p = this.held.get(key) ?? { qty: ZERO, value: ZERO };
    let value: Decimal;
    if (p.qty.isZero() || p.qty.isNeg() === amount.isNeg()) value = amount.times(rate);
    else if (amount.abs().gte(p.qty.abs())) value = p.value.neg().plus(amount.plus(p.qty).times(rate));
    else value = p.value.times(amount).div(p.qty);
    value = value.toDecimalPlaces(2);
    this.held.set(key, { qty: p.qty.plus(amount), value: p.value.plus(value) });
    return value;
  }

  /** EGP for 1 unit at the balance's average rate, or null when nothing is held. */
  rate(key: string): Decimal | null {
    const p = this.held.get(key);
    return p && !p.qty.isZero() ? p.value.div(p.qty) : null;
  }

}

const line = (code: string, amount: Decimal, memo?: string): GlLine =>
  amount.isNeg() ? { code, debit: ZERO, credit: amount.neg(), memo } : { code, debit: amount, credit: ZERO, memo };

/** Add an exchange difference line so debits equal credits. */
function balanced(lines: GlLine[]): GlLine[] {
  const kept = lines.filter((l) => !l.debit.isZero() || !l.credit.isZero());
  const diff = kept.reduce((s, l) => s.plus(l.debit).minus(l.credit), ZERO);
  return diff.isZero() ? kept : [...kept, line(CODES.fx, diff.neg(), "Exchange difference")];
}

type Pending = { date: Date; rank: number; seq: number; build: () => GlEntry | null };

/** Build the whole ledger: the chart, every journal entry in date order, and anything that needs fixing. */
export async function generalLedger() {
  const [chart, moneyAccounts, customers, suppliers, shipments, moves, invoices, customerPayments, supplierPayments, expenses, transfers, manual, creditNotes, cheques, assets, deliveryNotes, offsets] = await Promise.all([
    db.ledgerAccount.findMany({ orderBy: { code: "asc" } }),
    db.moneyAccount.findMany({ orderBy: { id: "asc" } }),
    db.customer.findMany({ where: { NOT: { openingBalance: 0 } } }),
    db.supplier.findMany({ where: { NOT: { openingBalance: 0 } } }),
    db.shipment.findMany({ include: { lines: true, charges: true, costAdjustments: true, supplier: true } }),
    db.stockMove.findMany({ where: { kind: { in: ["OPENING", "RECEIPT", "ADJUSTMENT"] } }, include: { lot: { include: { item: true, shipmentLine: true } } } }),
    db.invoice.findMany({ where: { status: "POSTED" }, include: { customer: true, lines: { include: { moves: true } } } }),
    db.customerPayment.findMany({ include: { customer: true } }),
    db.supplierPayment.findMany({ include: { supplier: true } }),
    db.expense.findMany(),
    db.transfer.findMany({ include: { fromAccount: true, toAccount: true } }),
    db.journalEntry.findMany({ include: { lines: { include: { ledgerAccount: true, moneyAccount: true } } } }),
    db.creditNote.findMany({ where: { status: "POSTED" }, include: { customer: true, invoice: true, lines: { include: { moves: true } } } }),
    db.cheque.findMany({ include: { customer: true, supplier: true } }),
    db.fixedAsset.findMany({ orderBy: { id: "asc" } }),
    db.deliveryNote.findMany({ where: { status: { not: "CANCELLED" } }, include: { lines: true, quote: true, customer: true, invoice: true } }),
    db.offset.findMany({ include: { customer: true, supplier: true } }),
  ]);

  const accounts: GlAccount[] = [
    ...chart.map((a) => ({ code: a.code, name: a.name, section: a.section, system: a.system, active: a.active, ledgerAccountId: a.id, parentCode: a.parentId ? chart.find((p) => p.id === a.parentId)?.code : undefined })),
    ...moneyAccounts.map((m) => ({ code: moneyCode(m), name: m.name, section: "CURRENT_ASSETS" as const, system: false, active: m.active, moneyAccountId: m.id, currency: m.currency })),
  ].sort((a, b) => a.code.localeCompare(b.code));

  const expenseCode = new Map(chart.filter((a) => EXPENSE_SECTIONS.includes(a.section)).map((a) => [a.name.trim().toLowerCase(), a.code]));
  const codeById = new Map(chart.map((a) => [a.id, a.code]));
  const warnings: string[] = [];
  const fx = new Positions();
  const money = new Map(moneyAccounts.map((m) => [m.id, m]));

  /** A line on a bank or cash account; foreign accounts are valued through their position. */
  const moneyLine = (accountId: number | null, amount: Decimal, rate: Decimal, memo?: string): GlLine => {
    const m = accountId ? money.get(accountId) : undefined;
    if (!m) return line(CODES.unassigned, amount.times(rate).toDecimalPlaces(2), memo);
    if (m.currency === "EGP") return line(moneyCode(m), amount, memo);
    return line(moneyCode(m), fx.move(`money:${m.id}`, amount, rate), memo);
  };
  /** A line on what is owed to a supplier in their currency. */
  const supplierLine = (supplierId: number, currency: string, amount: Decimal, rate: Decimal, memo?: string): GlLine =>
    line(CODES.suppliers, currency === "EGP" ? amount : fx.move(`supplier:${supplierId}:${currency}`, amount, rate), memo);

  /**
   * Lines on what a customer owes. What a customer has paid beyond what they owe is not a negative
   * receivable but money held for them: it sits in customer advances (2150) until a later invoice uses it.
   */
  const owed = new Map<number, Decimal>();
  const customerLines = (customerId: number, amount: Decimal, memo?: string): GlLine[] => {
    const before = owed.get(customerId) ?? ZERO;
    const after = before.plus(amount);
    owed.set(customerId, after);
    const receivableChange = Decimal.max(after, 0).minus(Decimal.max(before, 0));
    const advanceChange = Decimal.max(after.neg(), 0).minus(Decimal.max(before.neg(), 0));
    return [line(CODES.customers, receivableChange, memo), line(CODES.customerAdvances, advanceChange.neg(), advanceChange.gt(0) ? "Paid in advance" : "Advance used")].filter(
      (l) => !l.debit.isZero() || !l.credit.isZero(),
    );
  };

  const pending: Pending[] = [];
  const add = (date: Date, rank: number, seq: number, build: () => GlEntry | null) => pending.push({ date, rank, seq, build });

  // Opening balances, before anything else on their day.
  for (const m of moneyAccounts) {
    const amount = dec(m.openingBalance);
    if (amount.isZero()) continue;
    let rate = new Decimal(1);
    if (m.currency !== "EGP") {
      if (m.openingFxRate) rate = dec(m.openingFxRate);
      else warnings.push(`${m.name} has an opening balance in ${m.currency} with no exchange rate. Add the rate on the account so it is valued in EGP.`);
    }
    add(m.openingDate ?? dayOf(m.createdAt), 0, m.id, () => {
      const l = moneyLine(m.id, amount, rate);
      return { date: m.openingDate ?? dayOf(m.createdAt), ref: "Opening balance", href: `/accounts/${m.id}`, memo: m.name, lines: [l, line(CODES.opening, l.credit.minus(l.debit))] };
    });
  }
  for (const c of customers) {
    const date = c.openingBalanceDate ?? dayOf(c.createdAt);
    const amount = dec(c.openingBalance);
    add(date, 0, c.id, () => ({ date, ref: "Opening balance", href: `/customers/${c.id}`, memo: c.name, lines: [...customerLines(c.id, amount), line(CODES.opening, amount.neg())] }));
  }
  for (const s of suppliers) {
    const date = s.openingBalanceDate ?? dayOf(s.createdAt);
    const amount = dec(s.openingBalance);
    let rate = new Decimal(1);
    if (s.currency !== "EGP") {
      if (s.openingFxRate) rate = dec(s.openingFxRate);
      else warnings.push(`${s.name}'s opening balance is in ${s.currency} with no exchange rate. Add the rate on the supplier so it is valued in EGP.`);
    }
    add(date, 0, s.id, () => {
      const l = supplierLine(s.id, s.currency, amount.neg(), rate);
      return { date, ref: "Opening balance", href: `/suppliers/${s.id}`, memo: s.name, lines: [l, line(CODES.opening, l.credit.minus(l.debit))] };
    });
  }

  // Imports and local purchases: the supplier's bill when ordered, charges as they are paid, stock when received.
  for (const sh of shipments) {
    // A local supplier's invoice adds VAT, owed to them with the goods and reclaimed on 1410.
    const { goods, vat, total } = supplierBill(sh);
    const rate = dec(sh.fxRate);
    const goodsEgp = goods.times(rate).toDecimalPlaces(2);
    const href = `/shipments/${sh.id}`;
    if (!goods.isZero()) {
      // Owed to the supplier from the date on their invoice; until it is entered, the order date.
      const billed = billDate(sh);
      add(billed, 1, sh.id, () => ({
        date: billed,
        ref: sh.ref,
        href,
        memo: `${sh.local ? "Local purchase" : "Goods"} from ${sh.supplier.name}${sh.currency !== "EGP" ? ` · ${sh.currency} ${goods.toFixed(2)} at ${rate.toString()}` : ""}`,
        ...(sh.local ? { localPurchase: true as const } : {}),
        lines: balanced([
          line(CODES.transit, goodsEgp),
          line(CODES.vatIn, vat.times(rate).toDecimalPlaces(2), "VAT on the supplier's invoice"),
          supplierLine(sh.supplierId, sh.currency, total.neg(), rate),
        ]),
      }));
    }
    for (const c of sh.charges) {
      const label = [c.kind, c.description].filter(Boolean).join(" · ");
      // Import VAT is reclaimed against the VAT on sales, and the profits tax (أ.ت.ص) against income
      // tax; every other cost goes into the goods.
      const target = addsToCost(c) ? CODES.transit : c.kind === PROFITS_TAX ? CODES.profitsTaxWithheld : CODES.vatIn;
      const cost = dec(c.amountEgp);
      // An estimate is a cost owed until its invoice arrives.
      const estimate = c.estimateEgp ? dec(c.estimateEgp) : null;
      if (estimate) {
        const date = c.estimatedOn ?? sh.arrivalDate ?? sh.orderDate;
        add(date, 2, c.id, () => ({ date, ref: sh.ref, href, memo: `${label} · Estimate`, lines: [line(target, estimate), line(CODES.importCostsOwed, estimate.neg())] }));
      }
      if (c.estimated) continue;
      const date = c.date ?? sh.orderDate;
      add(date, 2, 1e9 + c.id, () => {
        const { amount, rate } = chargePaid(c);
        const acc = c.accountId ? money.get(c.accountId) : undefined;
        const advance = c.advanceAccountId ? codeById.get(c.advanceAccountId) : undefined;
        // Paid by a customs broker from money already sent to them: it comes off their advance, in EGP.
        // Paid in another currency from an EGP account: what left the account at that day's rate.
        const paid = advance
          ? line(advance, dec(c.amountEgp).neg(), "Paid by the customs broker")
          : acc && acc.currency === "EGP" && c.currency !== "EGP"
            ? line(moneyCode(acc), amount.times(rate).toDecimalPlaces(2).neg())
            : moneyLine(c.accountId, amount.neg(), rate);
        return {
          date,
          ref: sh.ref,
          href,
          memo: `${label}${c.currency !== "EGP" ? ` · ${c.currency} ${amount.toFixed(2)} at ${rate.toString()}` : ""}${estimate ? " · Actual invoice" : ""}`,
          // Against an estimate, the estimate is cleared and the difference added to the goods.
          lines: balanced(estimate ? [line(CODES.importCostsOwed, estimate), line(target, cost.minus(estimate)), paid] : [line(target, cost), paid]),
        };
      });
    }
    // Costs that changed after the goods arrived: the part for goods still in stock, and the part for goods sold.
    for (const a of sh.costAdjustments) {
      add(a.date, 3, 1e9 + a.id, () => {
        const stock = dec(a.stockEgp);
        const cogs = dec(a.cogsEgp);
        return {
          date: a.date,
          ref: sh.ref,
          href,
          memo: `Cost changed after arrival · ${a.memo}`,
          lines: [line(CODES.stock, stock, "Goods still in stock"), line(CODES.cogs, cogs, "Goods already sold"), line(CODES.transit, stock.plus(cogs).neg())].filter((l) => !l.debit.isZero() || !l.credit.isZero()),
        };
      });
    }
  }
  const receipts = new Map<number, typeof moves>();
  for (const m of moves) {
    if (m.kind === "RECEIPT" && m.lot.shipmentLine) receipts.set(m.lot.shipmentLine.shipmentId, [...(receipts.get(m.lot.shipmentLine.shipmentId) ?? []), m]);
  }
  for (const sh of shipments) {
    const got = receipts.get(sh.id);
    if (!got?.length) continue;
    const date = got[0].date;
    add(date, 3, sh.id, () => {
      const stock = got.reduce((s, m) => s.plus(dec(m.qty).times(dec(m.unitCostEgp))), ZERO).toDecimalPlaces(2);
      const goods = sh.lines.reduce((s, l) => s.plus(dec(l.qty).times(dec(l.unitPrice))), ZERO).times(dec(sh.fxRate)).toDecimalPlaces(2);
      // What the goods cost on the day they arrived: later changes are booked as cost adjustments.
      const later = sh.costAdjustments.reduce((s, a) => s.plus(dec(a.stockEgp)).plus(dec(a.cogsEgp)), ZERO);
      const landed = sh.charges.filter(addsToCost).reduce((s, c) => s.plus(dec(c.amountEgp)), goods).minus(later);
      return {
        date,
        ref: sh.ref,
        href: `/shipments/${sh.id}`,
        memo: "Received into stock",
        // Unit costs are kept to 4 decimals, so a few piasters of rounding go to cost of sales.
        lines: [line(CODES.stock, stock), line(CODES.transit, landed.neg()), line(CODES.cogs, landed.minus(stock), "Rounding")].filter((l) => !l.debit.isZero() || !l.credit.isZero()),
      };
    });
  }
  for (const m of moves) {
    if (m.kind === "RECEIPT") continue;
    const value = dec(m.qty).times(dec(m.unitCostEgp)).toDecimalPlaces(2);
    const opening = m.kind === "OPENING";
    add(m.date, opening ? 0 : 6, m.id, () => ({
      date: m.date,
      ref: m.lot.lotNo,
      href: `/stock/batches/${m.lotId}`,
      memo: opening ? `Opening stock · ${m.lot.item.name}` : `Stock count · ${m.lot.item.name}${m.note ? ` · ${m.note}` : ""}`,
      lines: [line(CODES.stock, value), line(opening ? CODES.opening : CODES.countDiff, value.neg())],
    }));
  }

  // Sales, with the cost of the exact lots sold.
  for (const inv of invoices) {
    add(inv.date, 4, inv.id, () => {
      const t = invoiceTotals(inv.lines, inv.vatRate.toString(), inv.whtRate.toString());
      // Invoices posted with withholding tax book it here, to 1430; invoices posted between Dec 4 and Dec 13 2026 left it to the payment.
      const wht = inv.whtAtPosting ? t.wht : ZERO;
      const cost = inv.lines.flatMap((l) => l.moves).reduce((s, m) => s.plus(dec(m.qty).neg().times(dec(m.unitCostEgp))), ZERO).toDecimalPlaces(2);
      return {
        date: inv.date,
        ref: inv.number,
        href: `/invoices/${inv.id}`,
        memo: inv.customer.name,
        lines: [...customerLines(inv.customerId, receivable(inv)), line(CODES.whtByCustomers, wht), line(inv.kind === "NON_TAXED" ? CODES.salesNonTaxed : CODES.sales, t.net.neg()), line(CODES.vatOut, t.vat.neg()), line(CODES.cogs, cost), line(CODES.stock, cost.neg())].filter(
          (l) => !l.debit.isZero() || !l.credit.isZero(),
        ),
      };
    });
  }

  // Credit notes: sales given back, and returned goods back into stock at the cost they left at.
  for (const cn of creditNotes) {
    add(cn.date, 4, 1e9 + cn.id, () => {
      const t = invoiceTotals(cn.lines, cn.vatRate.toString(), cn.whtRate.toString());
      const wht = cn.invoice.whtAtPosting ? t.wht : ZERO;
      const cost = cn.lines.flatMap((l) => l.moves).reduce((s, m) => s.plus(dec(m.qty).times(dec(m.unitCostEgp))), ZERO).toDecimalPlaces(2);
      return {
        date: cn.date,
        ref: cn.number,
        href: `/credit-notes/${cn.id}`,
        memo: `${cn.customer.name} · ${cn.invoice.number}`,
        lines: [line(CODES.returns, t.net), line(CODES.vatOut, t.vat), ...customerLines(cn.customerId, creditReceivable(cn).neg()), line(CODES.whtByCustomers, wht.neg()), line(CODES.stock, cost), line(CODES.cogs, cost.neg())].filter(
          (l) => !l.debit.isZero() || !l.credit.isZero(),
        ),
      };
    });
  }

  // Goods delivered before they are invoiced: the sale counts from the day they went out. Posting the
  // invoice takes this back on its own date and books the sale as invoiced, with its VAT and exact cost.
  for (const n of deliveryNotes) {
    const invoiced = n.invoice && n.invoice.status !== "DRAFT" ? n.invoice : null;
    if (invoiced && invoiced.date <= n.date) continue;
    const value = n.lines.reduce((s, l) => s.plus(dec(l.qty).times(dec(l.unitPrice))), ZERO).toDecimalPlaces(2);
    const cost = n.lines.reduce((s, l) => s.plus(dec(l.qty).times(dec(l.unitCost ?? 0))), ZERO).toDecimalPlaces(2);
    if (n.lines.some((l) => l.unitCost === null)) warnings.push(`Delivery note ${n.number} has products with no cost, so the goods it took out are booked at no cost until it is invoiced.`);
    const sales = n.quote.kind === "NON_TAXED" ? CODES.salesNonTaxed : CODES.sales;
    const lines = [line(CODES.delivered, value), line(sales, value.neg()), line(CODES.cogs, cost), line(CODES.stock, cost.neg())].filter((l) => !l.debit.isZero() || !l.credit.isZero());
    const href = `/delivery-notes/${n.id}`;
    add(n.date, 4, 2e9 + n.id, () => ({ date: n.date, ref: n.number, href, memo: `${n.customer.name} · Delivered, not yet invoiced`, lines }));
    if (invoiced) {
      const d = invoiced.date;
      add(d, 3, n.id, () => ({
        date: d,
        ref: n.number,
        href,
        memo: `${n.customer.name} · Invoiced as ${invoiced.number}`,
        lines: lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit })),
      }));
    }
  }

  // Money in and out.
  for (const p of customerPayments) {
    add(p.date, 5, p.createdAt.getTime(), () => ({
      date: p.date,
      ref: p.number,
      href: `/customers/${p.customerId}`,
      memo: `From ${p.customer.name}`,
      // The money, the tax the customer deducted for us, and anything written off, together settle what they owed.
      lines: [
        moneyLine(p.accountId, dec(p.amount), new Decimal(1)),
        line(CODES.whtByCustomers, dec(p.wht), "Tax deducted by the customer"),
        line(CODES.writtenOff, dec(p.writeOff), dec(p.writeOff).isNeg() ? "Credit closed" : "Written off"),
        ...customerLines(p.customerId, customerSettled(p).neg()),
      ].filter((l) => !l.debit.isZero() || !l.credit.isZero()),
    }));
  }
  for (const p of supplierPayments) {
    add(p.date, 5, p.createdAt.getTime(), () => {
      const amount = dec(p.amount);
      const rate = dec(p.fxRate);
      const acc = p.accountId ? money.get(p.accountId) : undefined;
      const paid = acc && acc.currency === "EGP" && p.currency !== "EGP" ? line(moneyCode(acc), amount.times(rate).toDecimalPlaces(2).neg()) : moneyLine(p.accountId, amount.neg(), rate);
      return {
        date: p.date,
        ref: p.number,
        href: `/suppliers/${p.supplierId}`,
        memo: `To ${p.supplier.name}${p.currency !== "EGP" ? ` · ${p.currency} ${amount.toFixed(2)} at ${rate.toString()}` : ""}`,
        // Tax kept back settles the supplier too; it is owed to the tax authority until paid over.
        lines: balanced([supplierLine(p.supplierId, p.currency, supplierSettled(p), rate), paid, line(CODES.whtPayable, dec(p.wht).neg(), "Tax kept back")]),
      };
    });
  }
  for (const e of expenses) {
    add(e.date, 5, e.createdAt.getTime(), () => ({
      date: e.date,
      ref: e.number,
      href: "/expenses",
      memo: [e.category, e.payee, e.description].filter(Boolean).join(" · "),
      lines: [
        line((e.ledgerAccountId && codeById.get(e.ledgerAccountId)) || expenseCode.get(e.category.trim().toLowerCase()) || CODES.otherExpense, dec(e.amount)),
        line(CODES.vatIn, dec(e.vat)),
        moneyLine(e.accountId, dec(e.amount).plus(dec(e.vat)).minus(dec(e.wht)).neg(), new Decimal(1)),
        line(CODES.whtPayable, dec(e.wht).neg(), "Tax kept back"),
      ].filter((l) => !l.debit.isZero() || !l.credit.isZero()),
    }));
  }
  for (const t of transfers) {
    add(t.date, 5, t.createdAt.getTime(), () => {
      const amount = dec(t.amount);
      const toAmount = dec(t.toAmount);
      const from = t.fromAccount.currency;
      const to = t.toAccount.currency;
      // The EGP side fixes the rate. Between two foreign accounts, what arrives takes the value of what left.
      const fromRate = from === "EGP" ? new Decimal(1) : to === "EGP" ? toAmount.div(amount) : (fx.rate(`money:${t.fromAccountId}`) ?? new Decimal(1));
      const out = moneyLine(t.fromAccountId, amount.neg(), fromRate);
      const toRate = to === "EGP" ? new Decimal(1) : from === "EGP" ? amount.div(toAmount) : out.credit.div(toAmount);
      return {
        date: t.date,
        ref: "Transfer",
        href: `/accounts/${t.fromAccountId}`,
        memo: `${t.fromAccount.name} to ${t.toAccount.name}${t.note ? ` · ${t.note}` : ""}`,
        lines: balanced([out, moneyLine(t.toAccountId, toAmount, toRate)]),
      };
    });
  }

  // Offsets: what a company owes as a customer set against what is owed to it as a supplier. No money
  // moves; a foreign supplier balance leaves at its booked rate, so a rate difference is an exchange difference.
  for (const o of offsets) {
    add(o.date, 5, o.createdAt.getTime(), () => {
      const amount = dec(o.amount);
      const rate = dec(o.fxRate);
      return {
        date: o.date,
        ref: o.number,
        href: `/customers/${o.customerId}`,
        memo: `Offset · ${o.customer.name} against ${o.supplier.name}${o.currency !== "EGP" ? ` · ${o.currency} ${amount.toFixed(2)} at ${rate.toString()}` : ""}`,
        lines: balanced([supplierLine(o.supplierId, o.currency, amount, rate), ...customerLines(o.customerId, dec(o.amountEgp).neg())]),
      };
    });
  }

  // Cheques: settle the customer or supplier when received or written, move money when cleared.
  for (const c of cheques) {
    const amount = dec(c.amount);
    const one = new Decimal(1);
    const href = `/cheques/${c.id}`;
    const seq = c.createdAt.getTime();
    if (c.direction === "RECEIVED") {
      const memo = `From ${c.customer?.name ?? ""} · Cheque ${c.chequeNo}`;
      add(c.date, 5, seq, () => ({ date: c.date, ref: c.number, href, memo, lines: [line(CODES.chequesIn, amount), ...customerLines(c.customerId ?? 0, amount.neg())] }));
      if (c.status === "CLEARED" && c.clearedOn) {
        const d = c.clearedOn;
        add(d, 5, seq, () => ({ date: d, ref: c.number, href, memo: `${memo} · Cleared`, lines: [moneyLine(c.accountId, amount, one), line(CODES.chequesIn, amount.neg())] }));
      }
      if (c.status === "BOUNCED" && c.bouncedOn) {
        const d = c.bouncedOn;
        add(d, 5, seq, () => ({ date: d, ref: c.number, href, memo: `${memo} · Bounced`, lines: [...customerLines(c.customerId ?? 0, amount), line(CODES.chequesIn, amount.neg())] }));
      }
    } else if (c.supplierId) {
      const supplierId = c.supplierId;
      const memo = `To ${c.supplier?.name ?? ""} · Cheque ${c.chequeNo}`;
      add(c.date, 5, seq, () => ({ date: c.date, ref: c.number, href, memo, lines: [supplierLine(supplierId, "EGP", amount, one), line(CODES.chequesOut, amount.neg())] }));
      if (c.status === "CLEARED" && c.clearedOn) {
        const d = c.clearedOn;
        add(d, 5, seq, () => ({ date: d, ref: c.number, href, memo: `${memo} · Cashed`, lines: [line(CODES.chequesOut, amount), moneyLine(c.accountId, amount.neg(), one)] }));
      }
      if (c.status === "BOUNCED" && c.bouncedOn) {
        const d = c.bouncedOn;
        add(d, 5, seq, () => ({ date: d, ref: c.number, href, memo: `${memo} · Returned`, lines: [line(CODES.chequesOut, amount), supplierLine(supplierId, "EGP", amount.neg(), one)] }));
      }
    }
  }

  // Fixed assets: bought, depreciated a share each month, and sold or scrapped.
  const now = today();
  const bookedBy = new Map(
    manual.flatMap((j) =>
      j.lines.filter((l) => l.ledgerAccount).map((l) => [l.id, { date: j.date, number: j.number, entryId: j.id, code: l.ledgerAccount!.code, parentCode: l.ledgerAccount!.parentId ? codeById.get(l.ledgerAccount!.parentId) : undefined }] as const),
    ),
  );
  for (const f of assets) {
    const href = `/ledger/assets/${f.id}`;
    const cost = dec(f.cost);
    const booked = f.journalLineId ? bookedBy.get(f.journalLineId) : undefined;
    if (booked) {
      // Bought through a manual entry: that entry is the purchase. Only a cost it put on another
      // account than 1510 (or a sub-account of it) is moved here, on the entry's date.
      if (booked.code !== CODES.fixedAssets && booked.parentCode !== CODES.fixedAssets) {
        add(booked.date, 7, booked.entryId + 0.5, () => ({
          date: booked.date,
          ref: f.number,
          href,
          memo: `Asset bought · ${f.name} · ${booked.number}`,
          lines: [line(CODES.fixedAssets, cost), line(booked.code, cost.neg())],
        }));
      }
    } else {
      add(f.acquiredOn, 5, f.createdAt.getTime(), () => ({
        date: f.acquiredOn,
        ref: f.number,
        href,
        memo: `Asset bought · ${f.name}`,
        lines: [line(CODES.fixedAssets, cost), line(CODES.vatIn, dec(f.vat)), moneyLine(f.accountId, cost.plus(dec(f.vat)).neg(), new Decimal(1))].filter((l) => !l.debit.isZero() || !l.credit.isZero()),
      }));
    }
    const schedule = depreciationSchedule(f, f.disposedOn && f.disposedOn < now ? f.disposedOn : now);
    for (const r of schedule) {
      add(r.date, 7, f.id, () => ({ date: r.date, ref: f.number, href, memo: `Depreciation · ${f.name}`, lines: [line(CODES.depreciation, r.amount), line(CODES.depreciationToDate, r.amount.neg())] }));
    }
    if (f.disposedOn) {
      const d = f.disposedOn;
      const depreciated = schedule.reduce((t, r) => t.plus(r.amount), ZERO);
      const proceeds = dec(f.disposalProceeds);
      add(d, 7, 1e9 + f.id, () => ({
        date: d,
        ref: f.number,
        href,
        memo: `Asset sold or scrapped · ${f.name}`,
        // What it brought in against its value in the books: the difference is a gain or a loss.
        lines: [
          moneyLine(f.disposalAccountId, proceeds, new Decimal(1)),
          line(CODES.depreciationToDate, depreciated),
          line(CODES.fixedAssets, cost.neg()),
          line(CODES.assetSales, cost.minus(depreciated).minus(proceeds), "Gain or loss on sale"),
        ].filter((l) => !l.debit.isZero() || !l.credit.isZero()),
      }));
    }
  }

  for (const j of manual) {
    add(j.date, 7, j.id, () => ({
      date: j.date,
      ref: j.number,
      href: `/ledger/journal/${j.id}`,
      memo: j.memo,
      manualId: j.id,
      lines: j.lines.map((l) => ({
        code: l.moneyAccount ? moneyCode(l.moneyAccount) : l.ledgerAccount!.code,
        debit: dec(l.debit),
        credit: dec(l.credit),
        memo: l.memo ?? undefined,
      })),
    }));
  }

  const built = pending
    .sort((a, b) => a.date.getTime() - b.date.getTime() || a.rank - b.rank || a.seq - b.seq)
    .map((p) => p.build())
    .filter((e): e is GlEntry => e !== null && e.lines.length > 0);
  const entries = withYearEnds(built, accounts, now);

  const unlinked =
    customerPayments.filter((p) => !p.accountId && dec(p.amount).gt(0)).length +
    supplierPayments.filter((p) => !p.accountId && dec(p.amount).gt(0)).length +
    expenses.filter((e) => !e.accountId && !dec(e.amount).plus(dec(e.vat)).minus(dec(e.wht)).isZero()).length +
    // A charge paid by a customs broker comes off their advance (1450), not off a bank or cash account.
    shipments.flatMap((sh) => sh.charges).filter((c) => !c.accountId && !c.advanceAccountId && !c.estimated).length;
  if (unlinked) {
    warnings.push(
      `${unlinked} payment${unlinked === 1 ? " doesn't" : "s and expenses don't"} say which bank or cash account was used, so ${unlinked === 1 ? "it sits" : "they sit"} in 1190. Move the total to the right account with a journal entry, or choose the account when recording from now on.`,
    );
  }

  return { accounts, entries, warnings };
}

export type Ledger = Awaited<ReturnType<typeof generalLedger>>;

const isIncome = (a: GlAccount | undefined) => !!a && SECTIONS[a.section].statement === "income";
const yearEnd = (y: number) => new Date(Date.UTC(y, 11, 31));

/**
 * Close each year that has ended. On 31 December, income and expense accounts are closed into
 * retained earnings (3200), so the new year starts them from zero. The balance sheet accounts are
 * also shown closed that day and opened again on 1 January: those two entries cancel out and are
 * for the record, since a balance sheet account simply carries its balance forward.
 */
function withYearEnds(entries: GlEntry[], accounts: GlAccount[], now: Date): GlEntry[] {
  if (!entries.length) return entries;
  const byCode = new Map(accounts.map((a) => [a.code, a]));
  const out: GlEntry[] = [];
  const running = new Map<string, Decimal>();
  const yearProfit = new Map<string, Decimal>();
  let year = entries[0].date.getUTCFullYear();
  const close = (y: number) => {
    const end = yearEnd(y);
    const closing = [...yearProfit.entries()].filter(([, v]) => !v.isZero()).map(([code, v]) => line(code, v.neg()));
    const profit = closing.reduce((s, l) => s.plus(l.debit).minus(l.credit), ZERO);
    if (closing.length) {
      out.push({ date: end, ref: "Year-end closing", memo: `Income and expenses of ${y} closed to retained earnings`, kind: "closing", lines: [...closing, line(CODES.retained, profit.neg(), profit.gte(0) ? "Profit for the year" : "Loss for the year")] });
      for (const l of closing) running.set(l.code, (running.get(l.code) ?? ZERO).plus(l.debit).minus(l.credit));
      running.set(CODES.retained, (running.get(CODES.retained) ?? ZERO).minus(profit));
    }
    yearProfit.clear();
    const balances = [...running.entries()].filter(([code, v]) => !v.isZero() && !isIncome(byCode.get(code))).sort(([a], [b]) => a.localeCompare(b));
    if (balances.length) {
      out.push({ date: end, ref: "Closing balances", memo: `Balance sheet accounts closed at the end of ${y}`, kind: "carry", lines: balances.map(([code, v]) => line(code, v.neg())) });
      out.push({ date: new Date(Date.UTC(y + 1, 0, 1)), ref: "Opening balances", memo: `Balances brought forward into ${y + 1}`, kind: "carry", lines: balances.map(([code, v]) => line(code, v)) });
    }
  };
  const lastClosed = now.getUTCFullYear() - 1;
  for (const e of entries) {
    while (e.date.getUTCFullYear() > year) {
      if (year <= lastClosed) close(year);
      year++;
    }
    out.push(e);
    for (const l of e.lines) {
      const v = l.debit.minus(l.credit);
      running.set(l.code, (running.get(l.code) ?? ZERO).plus(v));
      if (isIncome(byCode.get(l.code))) yearProfit.set(l.code, (yearProfit.get(l.code) ?? ZERO).plus(v));
    }
  }
  for (; year <= lastClosed; year++) close(year);
  // The opening entry of a year belongs before that year's first document.
  return out.sort((a, b) => a.date.getTime() - b.date.getTime() || Number(b.ref === "Opening balances") - Number(a.ref === "Opening balances"));
}

/**
 * Whether an entry counts in a period up to `to`. A year-end closing dated `to` itself is left out,
 * so a period ending on 31 December shows the year's income and expenses before they are closed.
 */
const counts = (e: GlEntry, to?: Date) => e.kind !== "carry" && !(e.kind === "closing" && to && e.date.getTime() === to.getTime());

/** Debits and credits per account between two dates (both included; either may be left open). */
export function totals(gl: Ledger, { from, to, closing = true }: { from?: Date; to?: Date; closing?: boolean } = {}) {
  const sums = new Map<string, { debit: Decimal; credit: Decimal }>();
  for (const e of gl.entries) {
    if ((from && e.date < from) || (to && e.date > to)) continue;
    if (!counts(e, to) || (!closing && e.kind === "closing")) continue;
    for (const l of e.lines) {
      const s = sums.get(l.code) ?? { debit: ZERO, credit: ZERO };
      sums.set(l.code, { debit: s.debit.plus(l.debit), credit: s.credit.plus(l.credit) });
    }
  }
  return sums;
}

/** An account's balance the way it is normally read: assets and expenses as debits, the rest as credits. */
export function normal(section: LedgerSection, t: { debit: Decimal; credit: Decimal } | undefined) {
  if (!t) return ZERO;
  return SECTIONS[section].debitNormal ? t.debit.minus(t.credit) : t.credit.minus(t.debit);
}

/** Every account's debits and credits before a day: the balance brought forward into it, year-end closings included. */
export function balancesBefore(gl: Ledger, day: Date) {
  const sums = new Map<string, { debit: Decimal; credit: Decimal }>();
  for (const e of gl.entries) {
    if (e.date >= day) break;
    if (e.kind === "carry") continue;
    for (const l of e.lines) {
      const s = sums.get(l.code) ?? { debit: ZERO, credit: ZERO };
      sums.set(l.code, { debit: s.debit.plus(l.debit), credit: s.credit.plus(l.credit) });
    }
  }
  return sums;
}

const net = (t: { debit: Decimal; credit: Decimal } | undefined) => (t ? t.debit.minus(t.credit) : ZERO);
const side = (v: Decimal) => ({ debit: v.gt(0) ? v : ZERO, credit: v.lt(0) ? v.neg() : ZERO });

/**
 * The trial balance for a period: each account's balance brought forward at the start, its debits
 * and credits in the period (`moves`, and `change`: the two netted to whichever side is larger), and
 * its balance at the end. Every balance sits on one side only, so no account shows as both a debit and a credit. Ending on 31 December shows the year before
 * its income and expenses are closed. Without `from`, the period starts on 1 January of `to`'s year.
 */
export function trialBalance(gl: Ledger, to: Date, from: Date = new Date(Date.UTC(to.getUTCFullYear(), 0, 1))) {
  const opening = balancesBefore(gl, from);
  const moves = totals(gl, { from, to });
  const rows = gl.accounts
    .map((a) => {
      const o = net(opening.get(a.code));
      const m = moves.get(a.code) ?? { debit: ZERO, credit: ZERO };
      const c = o.plus(m.debit).minus(m.credit);
      return { account: a, opening: side(o), moves: m, change: side(m.debit.minus(m.credit)), ...side(c) };
    })
    .filter((r) => [r.opening.debit, r.opening.credit, r.moves.debit, r.moves.credit, r.debit, r.credit].some((v) => !v.isZero()));
  const sum = (f: (r: (typeof rows)[number]) => Decimal) => rows.reduce((s, r) => s.plus(f(r)), ZERO);
  return {
    from,
    to,
    rows,
    opening: { debit: sum((r) => r.opening.debit), credit: sum((r) => r.opening.credit) },
    moves: { debit: sum((r) => r.moves.debit), credit: sum((r) => r.moves.credit) },
    change: { debit: sum((r) => r.change.debit), credit: sum((r) => r.change.credit) },
    debit: sum((r) => r.debit),
    credit: sum((r) => r.credit),
  };
}

/** Income statement lines per section for a period. Year-end closings are left out. */
export function incomeStatement(gl: Ledger, from: Date, to: Date) {
  return statementFrom(gl, totals(gl, { from, to, closing: false }));
}

function statementFrom(gl: Ledger, sums: Map<string, { debit: Decimal; credit: Decimal }>) {
  const section = (s: LedgerSection) => {
    const lines = gl.accounts
      .filter((a) => a.section === s)
      .map((a) => ({ account: a, amount: normal(s, sums.get(a.code)) }))
      .filter((l) => !l.amount.isZero());
    return { lines, total: lines.reduce((t, l) => t.plus(l.amount), ZERO) };
  };
  const revenue = section("REVENUE");
  const costOfSales = section("COST_OF_SALES");
  const selling = section("SELLING");
  const admin = section("ADMIN");
  const finance = section("FINANCE");
  const otherIncome = section("OTHER_INCOME");
  const incomeTax = section("INCOME_TAX");
  const grossProfit = revenue.total.minus(costOfSales.total);
  const operatingProfit = grossProfit.minus(selling.total).minus(admin.total).plus(otherIncome.total);
  const profitBeforeTax = operatingProfit.minus(finance.total);
  return { revenue, costOfSales, grossProfit, selling, admin, otherIncome, operatingProfit, finance, profitBeforeTax, incomeTax, netProfit: profitBeforeTax.minus(incomeTax.total) };
}

/**
 * Assets against liabilities and equity on a date. Profit of years already closed is in retained
 * earnings (3200); this year's profit, and any earlier profit not yet closed, are shown on their own lines.
 */
export function balanceSheet(gl: Ledger, asOf: Date) {
  const sums = totals(gl, { to: asOf });
  const yearStart = new Date(Date.UTC(asOf.getUTCFullYear(), 0, 1));
  const profitThisYear = incomeStatement(gl, yearStart, asOf).netProfit;
  const earlierProfit = statementFrom(gl, balancesBefore(gl, yearStart)).netProfit;
  const section = (s: LedgerSection) => {
    const lines = rollUp(gl.accounts.filter((a) => a.section === s), (a) => normal(s, sums.get(a.code)));
    return { lines, total: lines.reduce((t, l) => t.plus(l.amount), ZERO) };
  };
  const currentAssets = section("CURRENT_ASSETS");
  const fixedAssets = section("FIXED_ASSETS");
  const currentLiabilities = section("CURRENT_LIABILITIES");
  const longTermLiabilities = section("LONG_TERM_LIABILITIES");
  const equity = section("EQUITY");
  const totalAssets = currentAssets.total.plus(fixedAssets.total);
  const totalEquity = equity.total.plus(earlierProfit).plus(profitThisYear);
  const totalLiabilities = currentLiabilities.total.plus(longTermLiabilities.total);
  return { currentAssets, fixedAssets, totalAssets, currentLiabilities, longTermLiabilities, totalLiabilities, equity, earlierProfit, profitThisYear, totalEquity };
}

/** One account's movements in a period, with the balance brought forward and after each line. */
export function accountStatement(gl: Ledger, account: GlAccount, from: Date, to: Date) {
  const sign = (l: { debit: Decimal; credit: Decimal }) => (SECTIONS[account.section].debitNormal ? l.debit.minus(l.credit) : l.credit.minus(l.debit));
  let opening = ZERO;
  const rows: { entry: GlEntry; line: GlLine; balance: Decimal }[] = [];
  let balance = ZERO;
  let debit = ZERO;
  let credit = ZERO;
  for (const e of gl.entries) {
    if (e.date > to) break;
    if (e.date < from ? e.kind === "carry" : !counts(e, to)) continue;
    for (const l of e.lines) {
      if (l.code !== account.code) continue;
      if (e.date < from) opening = opening.plus(sign(l));
      else {
        if (!rows.length) balance = opening;
        balance = balance.plus(sign(l));
        debit = debit.plus(l.debit);
        credit = credit.plus(l.credit);
        rows.push({ entry: e, line: l, balance });
      }
    }
  }
  return { opening, rows, debit, credit, closing: rows.length ? balance : opening };
}
