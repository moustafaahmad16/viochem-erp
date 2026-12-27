import Decimal from "decimal.js";
import { db, type Tx } from "@/lib/db";
import { UserError } from "./errors";
import { CODES, generalLedger, totals } from "./gl";

/**
 * Money advanced to customs brokers (1450). VIOCHEM sends a broker a lump sum for the local costs of
 * several shipments (freight, clearance, duty, taxes); the broker pays them and settles up later.
 *
 * Sending the money is a journal entry: debit the broker's sub-account under 1450, credit the bank or
 * cash. Each cost the broker pays is then entered on its shipment as paid from that sub-account, so it
 * comes off the advance and never off the bank a second time. Whatever is left is what the broker
 * still holds. Below zero, the broker paid from their own pocket and VIOCHEM owes them the difference.
 */

/** The accounts a shipment cost can be paid from: each sub-account under 1450, or 1450 itself if it has none. */
export async function advanceAccounts(tx: Tx = db) {
  const parent = await tx.ledgerAccount.findUnique({ where: { code: CODES.brokerAdvances }, include: { children: { where: { active: true }, orderBy: { code: "asc" } } } });
  if (!parent || !parent.active) return [];
  return parent.children.length ? parent.children : [parent];
}

/** What each broker still holds, in EGP: advanced, less what they paid. Negative means VIOCHEM owes them. */
export async function advanceBalances() {
  const accounts = await advanceAccounts();
  if (!accounts.length) return [];
  const sums = totals(await generalLedger());
  return accounts.map((a) => {
    const t = sums.get(a.code);
    return { id: a.id, code: a.code, name: a.name, balance: t ? t.debit.minus(t.credit) : new Decimal(0) };
  });
}

/** Check a cost can be paid from this advance: an account under 1450, and only in EGP. */
export async function payingAdvance(tx: Tx, id: number, currency: string) {
  const account = (await advanceAccounts(tx)).find((a) => a.id === id);
  if (!account) throw new UserError("Choose a customs broker's account under 1450 that is in use.");
  if (currency !== "EGP") throw new UserError("A customs broker pays local costs in EGP. Enter this cost in EGP, or pay it from a bank account.");
  return account;
}

/** After a cost is paid from an advance: a warning when the broker has now paid more than they were sent. */
export async function advanceWarning(id: number) {
  const a = (await advanceBalances()).find((x) => x.id === id);
  if (!a || a.balance.gte(0)) return null;
  return `${a.code} ${a.name} is now EGP ${a.balance.neg().toFixed(2)} below zero: the broker has paid more than was sent to them, so VIOCHEM owes them that amount.`;
}
