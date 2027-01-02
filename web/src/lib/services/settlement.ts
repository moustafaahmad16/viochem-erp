import Decimal from "decimal.js";
import { addDays, formatDate } from "@/lib/dates";
import { db } from "@/lib/db";
import { UserError } from "./errors";
import { balancesBefore, CODES, generalLedger, SECTIONS, type GlAccount } from "./gl";
import { createJournal } from "./journal";
import { closedThrough } from "./lock";

/**
 * Account settlement (تسوية الحسابات), done once when the system starts part way through a year.
 * The system only holds what was recorded in it, so an account like VAT ends the year on the months
 * it saw. Here the real balance each account closed the year on is typed in, and one entry dated
 * 31 December brings every account to it, against 3900 Opening balances. From 1 January the
 * accounts carry those balances forward like any other.
 *
 * Only balance sheet accounts kept by hand can be settled. Customers, suppliers, stock, cheques and
 * the like are kept from documents, and bank and cash accounts have their own opening balance,
 * so settling them here would leave them out of step with the documents behind them.
 */

const ZERO = new Decimal(0);
/** Settlement entries are numbered ADJ-2026-0001, apart from ordinary journal entries. */
export const SETTLEMENT_PREFIX = "ADJ";

export type SettlementRow = {
  /** "vat" for VAT, otherwise the account's code. */
  key: string;
  codes: string[];
  name: string;
  /** Tax balances are listed first, the rest under "Other accounts". */
  tax: boolean;
  /** The side the balance normally sits on. */
  debitNormal: boolean;
  /** What the system holds on the last day of the year: debit positive, credit negative. */
  balance: Decimal;
};

/** 1200.00 Dr, 1200.00 Cr or 0.00. */
const sided = (v: Decimal) => (v.isZero() ? "0.00" : `${v.abs().toFixed(2)} ${v.lt(0) ? "Cr" : "Dr"}`);
const yearEnd = (year: number) => new Date(Date.UTC(year, 11, 31));
const TAX_CODES: string[] = [CODES.whtByCustomers, CODES.profitsTaxWithheld, CODES.whtPayable];

function settleable(a: GlAccount) {
  return a.ledgerAccountId && a.active && !a.system && SECTIONS[a.section].statement === "balance" && a.code !== CODES.opening;
}

/** The accounts that can be settled for a year, with what the system holds for each on 31 December. */
export async function settlementReview(year: number) {
  const date = yearEnd(year);
  const [gl, closed, done] = await Promise.all([
    generalLedger(),
    closedThrough(),
    db.journalEntry.findMany({ where: { date, number: { startsWith: `${SETTLEMENT_PREFIX}-` } }, select: { id: true, number: true } }),
  ]);
  const sums = balancesBefore(gl, addDays(date, 1));
  const bal = (code: string) => {
    const s = sums.get(code);
    return s ? s.debit.minus(s.credit) : ZERO;
  };
  const byCode = new Map(gl.accounts.map((a) => [a.code, a]));
  const rows: SettlementRow[] = [];
  // VAT is one balance to the tax authority, kept in two accounts: VAT on sales less VAT on purchases.
  if (byCode.get(CODES.vatOut) && byCode.get(CODES.vatIn)) {
    rows.push({ key: "vat", codes: [CODES.vatIn, CODES.vatOut], name: "VAT (on sales less on purchases)", tax: true, debitNormal: false, balance: bal(CODES.vatIn).plus(bal(CODES.vatOut)) });
  }
  for (const code of TAX_CODES) {
    const a = byCode.get(code);
    if (a && settleable(a)) rows.push({ key: code, codes: [code], name: a.name, tax: true, debitNormal: SECTIONS[a.section].debitNormal, balance: bal(code) });
  }
  // A main account with sub-accounts is settled through its sub-accounts.
  const parents = new Set(gl.accounts.map((a) => a.parentCode).filter(Boolean));
  for (const a of gl.accounts) {
    if (!settleable(a) || parents.has(a.code) || TAX_CODES.includes(a.code) || a.code === CODES.vatIn || a.code === CODES.vatOut) continue;
    // Accumulated depreciation sits under fixed assets but has a credit balance.
    const debitNormal = a.code === CODES.depreciationToDate ? false : SECTIONS[a.section].debitNormal;
    rows.push({ key: a.code, codes: [a.code], name: a.name, tax: false, debitNormal, balance: bal(a.code) });
  }
  return { year, date, rows, done, locked: !!closed && closed >= date, accountIds: new Map(gl.accounts.map((a) => [a.code, a.ledgerAccountId])) };
}

export type SettlementReview = Awaited<ReturnType<typeof settlementReview>>;

/**
 * Bring each account to its real balance on 31 December. `targets` holds, per row key, the balance
 * it should have (debit positive, credit negative); rows left out stay as they are. Returns the
 * entry, or null when every account already has its balance.
 */
export async function settleAccounts(year: number, targets: Map<string, Decimal>, createdBy: string | null) {
  const review = await settlementReview(year);
  if (review.done.length) throw new UserError(`The accounts were already settled for ${year} in ${review.done[0].number}. Delete that entry first to settle them again.`);
  const lines: { account: string; debit: string; credit: string; memo: string | null }[] = [];
  let offset = ZERO;
  const idOf = (code: string) => {
    const id = review.accountIds.get(code);
    if (!id) throw new UserError(`Account ${code} isn't in the chart.`);
    return `L${id}`;
  };
  for (const [key, target] of targets) {
    const row = review.rows.find((r) => r.key === key);
    if (!row) throw new UserError(`Account ${key} can't be settled here.`);
    if (target.decimalPlaces() > 2) throw new UserError("Amounts can have at most 2 decimals.");
    const diff = target.minus(row.balance);
    if (diff.isZero()) continue;
    // VAT: more owed goes on VAT on sales, more credit on VAT on purchases.
    const code = key === "vat" ? (diff.gt(0) ? CODES.vatIn : CODES.vatOut) : key;
    const memo = `In the system ${sided(row.balance)}, actual ${sided(target)}`;
    lines.push(diff.gt(0) ? { account: idOf(code), debit: diff.toString(), credit: "0", memo } : { account: idOf(code), debit: "0", credit: diff.neg().toString(), memo });
    offset = offset.plus(diff);
  }
  if (!lines.length) return null;
  lines.push(offset.gt(0) ? { account: idOf(CODES.opening), debit: "0", credit: offset.toString(), memo: null } : { account: idOf(CODES.opening), debit: offset.neg().toString(), credit: "0", memo: null });
  return createJournal({
    date: review.date,
    memo: `Settling the accounts to their actual balances on ${formatDate(review.date)}`,
    createdBy,
    lines,
    prefix: SETTLEMENT_PREFIX,
  });
}
