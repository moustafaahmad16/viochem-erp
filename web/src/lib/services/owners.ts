import Decimal from "decimal.js";
import { db } from "@/lib/db";
import { UserError } from "./errors";
import { addAccount } from "./chart";
import { createJournal } from "./journal";

/**
 * The partners' money: capital paid in or taken back, and what they draw out or put in day to day.
 * Each is an ordinary journal entry between a bank or cash account and an equity account, made
 * from a simple form so no one has to write the entry by hand or book it as an expense.
 *
 * Capital is kept in 31xx accounts (3100 Capital, or one per partner like 3101 Capital - Ahmed).
 * Drawings and money a partner lends the company go through 33xx (3300 Partners' current accounts,
 * or one per partner). Investors are not owners: what they put in is owed back to them, so each has
 * a sub-account under 2420 Investors, a liability.
 */

export const OWNER_KINDS = {
  CAPITAL_IN: { label: "Capital paid in", group: "31", moneyIn: true, memo: "Capital paid in" },
  CAPITAL_OUT: { label: "Capital taken back", group: "31", moneyIn: false, memo: "Capital taken back" },
  DRAWING: { label: "Partner's drawing", group: "33", moneyIn: false, memo: "Partner's drawing" },
  PARTNER_IN: { label: "Partner put money in", group: "33", moneyIn: true, memo: "Partner put money in" },
  INVESTOR_IN: { label: "Investor put money in", group: "2420", moneyIn: true, memo: "Investor put money in" },
  INVESTOR_OUT: { label: "Paid to an investor", group: "2420", moneyIn: false, memo: "Paid to an investor" },
} as const;
export type OwnerKind = keyof typeof OWNER_KINDS;
export type OwnerGroup = "31" | "33" | "2420";

const DEFAULT_CODE: Record<OwnerGroup, string> = { "31": "3100", "33": "3300", "2420": "2420" };
export const INVESTORS_CODE = "2420";
const groupOf = (code: string): OwnerGroup | null => (code.startsWith("31") ? "31" : code.startsWith("33") ? "33" : code === INVESTORS_CODE || code.startsWith(`${INVESTORS_CODE}-`) ? "2420" : null);

export type OwnerAccount = { id: number; code: string; name: string; group: OwnerGroup; parentId: number | null; balance: Decimal };

/** The capital, current and investor accounts, with what each holds: credit less debit, so money in from a partner or investor is positive. */
export async function ownerAccounts(): Promise<OwnerAccount[]> {
  const accounts = await db.ledgerAccount.findMany({
    where: {
      system: false,
      OR: [
        { section: "EQUITY", code: { startsWith: "31" } },
        { section: "EQUITY", code: { startsWith: "33" } },
        { code: INVESTORS_CODE },
        { code: { startsWith: `${INVESTORS_CODE}-` } },
      ],
    },
    orderBy: { code: "asc" },
  });
  const sums = await db.journalLine.groupBy({ by: ["ledgerAccountId"], where: { ledgerAccountId: { in: accounts.map((a) => a.id) } }, _sum: { debit: true, credit: true } });
  const byId = new Map(sums.map((s) => [s.ledgerAccountId, new Decimal(s._sum.credit?.toString() ?? 0).minus(s._sum.debit?.toString() ?? 0)]));
  return accounts
    .filter((a) => a.active || !(byId.get(a.id) ?? new Decimal(0)).isZero())
    .map((a) => ({ id: a.id, code: a.code, name: a.name, group: groupOf(a.code)!, parentId: a.parentId, balance: byId.get(a.id) ?? new Decimal(0) }));
}

export type OwnerMoneyInput = {
  kind: OwnerKind;
  /** The partner's own 31xx or 33xx account, or the investor's under 2420; empty means 3100, 3300 or 2420. */
  ledgerAccountId: number | null;
  moneyAccountId: number;
  amount: string;
  date: Date;
  note: string | null;
  createdBy: string | null;
};

/** Book capital or a drawing: money in debits the bank or cash and credits the partner; money out is the reverse. */
export async function recordOwnerMoney(input: OwnerMoneyInput) {
  const kind = OWNER_KINDS[input.kind];
  if (!kind) throw new UserError("Choose what happened.");
  const account = input.ledgerAccountId
    ? await db.ledgerAccount.findUnique({ where: { id: input.ledgerAccountId } })
    : await db.ledgerAccount.findUnique({ where: { code: DEFAULT_CODE[kind.group] } });
  if (!account) throw new UserError("Choose the partner's account.");
  if (groupOf(account.code) !== kind.group || (kind.group !== "2420" && account.section !== "EQUITY")) {
    const where = { "31": "a capital account (31xx)", "33": "a current account (33xx)", "2420": "an investor's account (under 2420)" }[kind.group];
    throw new UserError(`${kind.label} goes to ${where}, not ${account.code} ${account.name}.`);
  }
  const amount = new Decimal(input.amount);
  if (amount.lte(0)) throw new UserError("Amount must be more than 0.");
  const money = `M${input.moneyAccountId}`;
  const partner = `L${account.id}`;
  const value = amount.toFixed(2);
  const memo = [kind.memo, account.code === DEFAULT_CODE[kind.group] ? null : account.name, input.note].filter(Boolean).join(" · ");
  return createJournal({
    date: input.date,
    memo,
    createdBy: input.createdBy,
    lines: kind.moneyIn
      ? [{ account: money, debit: value, credit: "", memo: null }, { account: partner, debit: "", credit: value, memo: null }]
      : [{ account: partner, debit: value, credit: "", memo: null }, { account: money, debit: "", credit: value, memo: null }],
  });
}

/** A partner gets their own capital account (31xx) and current account (33xx), on the next free codes. */
export async function addPartner(name: string, names: { capital: (name: string) => string; current: (name: string) => string } = { capital: (n) => `Capital - ${n}`, current: (n) => `Current account - ${n}` }) {
  const clean = name.replace(/\s+/g, " ").trim();
  if (!clean) throw new UserError("Name is required.");
  const used = new Set((await db.ledgerAccount.findMany({ select: { code: true } })).map((a) => a.code));
  const next = (group: "31" | "33") => {
    for (let n = 1; n <= 99; n++) {
      const code = `${group}${String(n).padStart(2, "0")}`;
      if (!used.has(code)) return code;
    }
    throw new UserError("There is no free account code left for another partner.");
  };
  return db.$transaction([
    db.ledgerAccount.create({ data: { code: next("31"), name: names.capital(clean), section: "EQUITY" } }),
    db.ledgerAccount.create({ data: { code: next("33"), name: names.current(clean), section: "EQUITY" } }),
  ]);
}

/** An investor gets their own sub-account under 2420 Investors. */
export async function addInvestor(name: string) {
  const parent = await db.ledgerAccount.findUnique({ where: { code: INVESTORS_CODE } });
  if (!parent) throw new UserError(`Account ${INVESTORS_CODE} Investors is missing from the chart of accounts.`);
  return addAccount({ name, parentId: parent.id });
}

/** Recent manual entries on the partners' and investors' accounts, newest first. */
export async function ownerEntries(take = 20) {
  return db.journalEntry.findMany({
    where: {
      lines: {
        some: {
          ledgerAccount: {
            OR: [
              { section: "EQUITY", code: { startsWith: "31" } },
              { section: "EQUITY", code: { startsWith: "33" } },
              { code: INVESTORS_CODE },
              { code: { startsWith: `${INVESTORS_CODE}-` } },
            ],
          },
        },
      },
    },
    include: { lines: { include: { ledgerAccount: true, moneyAccount: true } } },
    orderBy: [{ date: "desc" }, { id: "desc" }],
    take,
  });
}
