import { db, type Tx } from "@/lib/db";
import { dayOf, formatDate } from "@/lib/dates";
import { UserError } from "./errors";

/**
 * Closing the books. Once a period's figures have been reported (a VAT return, the year's accounts),
 * nothing dated in it may change: no new document, no edit, no deletion, no cancellation. A mistake
 * found later is corrected in an open period, with a credit note or a journal entry.
 */

type Client = Tx | typeof db;

/** The last day of the closed books, or null when nothing is closed. */
export async function closedThrough(client: Client = db): Promise<Date | null> {
  const s = await client.booksSettings.findUnique({ where: { id: 1 } });
  return s?.closedThrough ?? null;
}

/** Refuse when any of the dates falls in closed books. Empty dates are ignored. */
export async function assertOpen(client: Client, ...dates: (Date | null | undefined)[]) {
  const closed = await closedThrough(client);
  if (!closed) return;
  const inside = dates.filter((d): d is Date => !!d && d <= closed);
  if (!inside.length) return;
  const first = inside.reduce((a, b) => (a < b ? a : b));
  throw new UserError(
    `The books are closed up to ${formatDate(closed)}, so nothing dated ${formatDate(first)} can be added, changed or removed. Date the correction after ${formatDate(closed)}, or reopen the books first.`,
  );
}

/** Close the books up to a day, or reopen them all with null. */
export async function setClosedThrough(date: Date | null) {
  await db.booksSettings.upsert({ where: { id: 1 }, create: { id: 1, closedThrough: date }, update: { closedThrough: date } });
}

type Opening = { openingBalance: { toString(): string }; date: Date | null; rate?: { toString(): string } | null; createdAt: Date };

/** An opening balance is an entry in the books on its date: it can't change once that date is closed. */
export async function assertOpeningOpen(client: Client, before: Opening, after: Omit<Opening, "createdAt">) {
  const same =
    before.openingBalance.toString() === after.openingBalance.toString() &&
    (before.date?.getTime() ?? null) === (after.date?.getTime() ?? null) &&
    (before.rate?.toString() ?? null) === (after.rate?.toString() ?? null);
  if (same || (Number(before.openingBalance.toString()) === 0 && Number(after.openingBalance.toString()) === 0)) return;
  await assertOpen(client, before.date ?? dayOf(before.createdAt), after.date ?? dayOf(before.createdAt));
}
