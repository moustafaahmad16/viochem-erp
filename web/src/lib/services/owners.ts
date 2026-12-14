import Decimal from "decimal.js";
import { db } from "@/lib/db";
import { UserError } from "./errors";
import { createJournal } from "./journal";

/**
 * The partners' money: capital paid in or taken back, and what they draw out or put in day to day.
 * Each is an ordinary journal entry between a bank or cash account and an equity account, made
 * from a simple form so no one has to write the entry by hand or book it as an expense.
 *
 * Capital is kept in 31xx accounts (3100 Capital, or one per partner like 3101 Capital - Ahmed).
 * Drawings and money a partner lends the company go through 33xx (3300 Partners' current accounts,
 * or one per partner).
 */

export const OWNER_KINDS = {
  CAPITAL_IN: { label: "Capital paid in", group: "31", moneyIn: true, memo: "Capital paid in" },
  CAPITAL_OUT: { label: "Capital taken back", group: "31", moneyIn: false, memo: "Capital taken back" },
  DRAWING: { label: "Partner's drawing", group: "33", moneyIn: false, memo: "Partner's drawing" },
  PARTNER_IN: { label: "Partner put money in", group: "33", moneyIn: true, memo: "Partner put money in" },
} as const;
export type OwnerKind = keyof typeof OWNER_KINDS;

const DEFAULT_CODE = { "31": "3100", "33": "3300" } as const;

export type OwnerAccount = { id: number; code: string; name: string; group: "31" | "33"; balance: Decimal };

/** The capital and current accounts, with what each holds: credit less debit, so money in from a partner is positive. */
export async function ownerAccounts(): Promise<OwnerAccount[]> {
  const accounts = await db.ledgerAccount.findMany({
    where: { section: "EQUITY", system: false, OR: [{ code: { startsWith: "31" } }, { code: { startsWith: "33" } }] },
    orderBy: { code: "asc" },
  });
  const sums = await db.journalLine.groupBy({ by: ["ledgerAccountId"], where: { ledgerAccountId: { in: accounts.map((a) => a.id) } }, _sum: { debit: true, credit: true } });
  const byId = new Map(sums.map((s) => [s.ledgerAccountId, new Decimal(s._sum.credit?.toString() ?? 0).minus(s._sum.debit?.toString() ?? 0)]));
  return accounts
    .filter((a) => a.active || !(byId.get(a.id) ?? new Decimal(0)).isZero())
    .map((a) => ({ id: a.id, code: a.code, name: a.name, group: a.code.slice(0, 2) as "31" | "33", balance: byId.get(a.id) ?? new Decimal(0) }));
}

export type OwnerMoneyInput = {
  kind: OwnerKind;
  /** The partner's own 31xx or 33xx account; empty means 3100 or 3300. */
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
  if (!account || account.section !== "EQUITY") throw new UserError("Choose the partner's account.");
  if (!account.code.startsWith(kind.group)) {
    throw new UserError(kind.group === "31" ? `Capital goes to a capital account (31xx), not ${account.code} ${account.name}.` : `Drawings go to a current account (33xx), not ${account.code} ${account.name}.`);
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

/** Recent manual entries on the partners' accounts, newest first. */
export async function ownerEntries(take = 20) {
  return db.journalEntry.findMany({
    where: { lines: { some: { ledgerAccount: { section: "EQUITY", OR: [{ code: { startsWith: "31" } }, { code: { startsWith: "33" } }] } } } },
    include: { lines: { include: { ledgerAccount: true, moneyAccount: true } } },
    orderBy: [{ date: "desc" }, { id: "desc" }],
    take,
  });
}
