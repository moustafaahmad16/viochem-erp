import Decimal from "decimal.js";
import { db } from "@/lib/db";
import { activeAccount } from "./banking";
import { UserError } from "./errors";
import { assertOpen } from "./lock";
import { nextNumber } from "./numbering";

/**
 * Fixed assets: equipment, vehicles, furniture, computers. Buying one is not an expense: its cost
 * goes to 1510 and is spread over its useful life as depreciation, the same share each month
 * (straight line), from the month it was bought, down to the value expected to be left at the end.
 * Repairs and upkeep that keep it working are ordinary expenses.
 */

const dec = (v: { toString(): string }) => new Decimal(v.toString());

type Asset = { acquiredOn: Date; cost: { toString(): string }; salvage: { toString(): string }; lifeMonths: number; disposedOn: Date | null };

/** The last day of the month a date is in. */
export const monthEnd = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));

/**
 * Each month's depreciation, dated the month's last day, up to and including `upTo`. A month is
 * charged only once it has ended; none after the asset is sold or scrapped. The last month takes
 * any rounding, so the total is exactly the cost less the value left.
 */
export function depreciationSchedule(a: Asset, upTo: Date): { date: Date; amount: Decimal }[] {
  const base = dec(a.cost).minus(dec(a.salvage));
  if (base.lte(0) || a.lifeMonths <= 0) return [];
  const monthly = base.div(a.lifeMonths).toDecimalPlaces(2);
  const rows: { date: Date; amount: Decimal }[] = [];
  let charged = new Decimal(0);
  for (let i = 0; i < a.lifeMonths; i++) {
    const date = monthEnd(new Date(Date.UTC(a.acquiredOn.getUTCFullYear(), a.acquiredOn.getUTCMonth() + i, 1)));
    if (date > upTo) break;
    if (a.disposedOn && date >= monthEnd(a.disposedOn)) break;
    const amount = i === a.lifeMonths - 1 ? base.minus(charged) : monthly;
    charged = charged.plus(amount);
    rows.push({ date, amount });
  }
  return rows;
}

/** Cost, depreciation so far and the value in the books on a day. */
export function bookValue(a: Asset, on: Date) {
  const depreciated = depreciationSchedule(a, on).reduce((s, r) => s.plus(r.amount), new Decimal(0));
  return { cost: dec(a.cost), depreciated, value: dec(a.cost).minus(depreciated) };
}

export type AssetInput = {
  name: string;
  category: string | null;
  acquiredOn: Date;
  cost: string;
  vat: string;
  accountId: number | null;
  lifeMonths: number;
  salvage: string;
  notes: string | null;
};

function check(a: AssetInput) {
  if (!a.name.trim()) throw new UserError("Name is required.");
  const cost = new Decimal(a.cost);
  if (cost.lte(0)) throw new UserError("Cost must be more than 0.");
  if (new Decimal(a.vat || 0).lt(0)) throw new UserError("VAT can't be negative.");
  if (!Number.isInteger(a.lifeMonths) || a.lifeMonths < 1 || a.lifeMonths > 600) throw new UserError("Useful life must be between 1 and 600 months.");
  const salvage = new Decimal(a.salvage || 0);
  if (salvage.lt(0) || salvage.gte(cost)) throw new UserError("The value left at the end must be less than the cost.");
}

/** An asset bought, numbered FA-YYYY-0001, paid from a bank account or cash box. */
export async function addAsset(a: AssetInput) {
  check(a);
  return db.$transaction(async (tx) => {
    await assertOpen(tx, a.acquiredOn);
    await activeAccount(tx, a.accountId, { egpOnly: true });
    return tx.fixedAsset.create({
      data: { ...a, name: a.name.trim(), vat: a.vat || "0", salvage: a.salvage || "0", number: await nextNumber(tx, "FA", a.acquiredOn) },
    });
  });
}

/** Sold or scrapped: what it brought in (nothing when scrapped), and into which account. */
export async function disposeAsset(id: number, p: { date: Date; proceeds: string; accountId: number | null }) {
  const proceeds = new Decimal(p.proceeds || 0);
  if (proceeds.lt(0)) throw new UserError("The amount received can't be negative.");
  if (proceeds.gt(0) && !p.accountId) throw new UserError("Choose the account the money went into.");
  return db.$transaction(async (tx) => {
    const a = await tx.fixedAsset.findUniqueOrThrow({ where: { id } });
    if (a.disposedOn) throw new UserError("This asset is already sold or scrapped.");
    if (p.date < a.acquiredOn) throw new UserError("It can't be sold before it was bought.");
    await assertOpen(tx, p.date);
    await activeAccount(tx, p.accountId, { egpOnly: true });
    return tx.fixedAsset.update({ where: { id }, data: { disposedOn: p.date, disposalProceeds: proceeds.toString(), disposalAccountId: proceeds.gt(0) ? p.accountId : null } });
  });
}

/** Remove an asset entered by mistake. Its purchase, depreciation and sale leave the books. */
export async function deleteAsset(id: number) {
  return db.$transaction(async (tx) => {
    const a = await tx.fixedAsset.findUnique({ where: { id } });
    if (!a) return;
    await assertOpen(tx, a.acquiredOn);
    await tx.fixedAsset.delete({ where: { id } });
  });
}
