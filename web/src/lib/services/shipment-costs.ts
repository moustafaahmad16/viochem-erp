import Decimal from "decimal.js";
import type { MoneyAccount } from "@prisma/client";
import { addsToCost, landedUnitCosts } from "@/lib/costing";
import { db, type Tx } from "@/lib/db";
import { today } from "@/lib/dates";
import { payingAdvance } from "./advances";
import { activeAccount, amountInAccount } from "./banking";
import { UserError } from "./errors";
import { assertOpen } from "./lock";

/**
 * The costs on top of an import shipment's goods: freight, duty, clearance and the rest.
 *
 * A cost can be paid in EGP or in another currency (freight is often paid in USD); its EGP value is
 * taken at the rate on the day it is paid. A cost whose invoice hasn't arrived yet can be entered as
 * an estimate, so the goods carry it from the day they arrive. When the invoice comes, the estimate
 * is replaced by the actual amount.
 *
 * Once the goods are received, a change in the costs is not pushed back into sales already made:
 * the share for what is still in stock goes into its cost, and the share for what was already sold
 * goes to cost of sales on the day of the change (see ShipmentCostAdjustment).
 */

const dec = (v: { toString(): string }) => new Decimal(v.toString());
const ZERO = new Decimal(0);

function positive(v: string, what: string) {
  const d = new Decimal(v);
  if (d.lte(0)) throw new UserError(`${what} must be more than 0.`);
  return d;
}

function currencyCode(c: string) {
  const code = c.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) throw new UserError("Choose a currency.");
  return code;
}

/** EGP per unit, or 1 for EGP. */
function rateFor(currency: string, rate: string | null, label = "Exchange rate") {
  if (currency === "EGP") return new Decimal(1);
  if (!rate) throw new UserError(`Enter the exchange rate for ${currency}: how many EGP for 1 ${currency}.`);
  return positive(rate, label);
}

/** The account must be able to pay this currency: an EGP account, or one in the same currency. */
async function payingAccount(tx: Tx, accountId: number | null, currency: string, amount: Decimal, rate: Decimal): Promise<MoneyAccount | null> {
  const account = await activeAccount(tx, accountId);
  if (account) amountInAccount(account, currency, amount, rate);
  return account;
}

/** Paid from a bank or cash account, or by a customs broker from their advance (under 1450), never both. */
async function paidFrom(tx: Tx, p: { accountId: number | null; advanceAccountId?: number | null }, currency: string, amount: Decimal, rate: Decimal) {
  if (p.advanceAccountId) {
    if (p.accountId) throw new UserError("Choose either a bank or cash account or a customs broker's advance, not both.");
    await payingAdvance(tx, p.advanceAccountId, currency);
    return { accountId: null, advanceAccountId: p.advanceAccountId };
  }
  await payingAccount(tx, p.accountId, currency, amount, rate);
  return { accountId: p.accountId, advanceAccountId: null };
}

/** Each line's total landed cost in EGP, and the unit costs, from the shipment's charges as they are now. */
async function landed(tx: Tx, shipmentId: number) {
  const shipment = await tx.shipment.findUniqueOrThrow({ where: { id: shipmentId }, include: { lines: { include: { lot: true } }, charges: true } });
  const units = landedUnitCosts(
    shipment.lines.map((l) => ({ id: l.id, qty: dec(l.qty), unitPrice: dec(l.unitPrice) })),
    dec(shipment.fxRate),
    shipment.charges.filter(addsToCost).map((c) => dec(c.amountEgp)),
    shipment.allocation,
  );
  const charges = shipment.charges.filter(addsToCost).reduce((s, c) => s.plus(dec(c.amountEgp)), ZERO);
  const goods = shipment.lines.reduce((s, l) => s.plus(dec(l.qty).times(dec(l.unitPrice)).times(dec(shipment.fxRate))), ZERO).toDecimalPlaces(2);
  return { shipment, units, total: charges.plus(goods) };
}

/**
 * Make a change to a shipment's costs, or to the rate its goods are valued at. Before the goods arrive, that's all. After, each batch's cost
 * per unit is updated for what is still in stock, and a cost adjustment records how much of the
 * change went to stock and how much to cost of sales. Sales already made keep the cost they had.
 */
export async function changeCosts<T>(tx: Tx, shipmentId: number, date: Date, memo: string, change: () => Promise<T>): Promise<T> {
  await assertOpen(tx, date);
  const before = await landed(tx, shipmentId);
  const result = await change();
  if (before.shipment.status !== "RECEIVED") return result;
  const after = await landed(tx, shipmentId);
  const total = after.total.minus(before.total);
  if (total.isZero()) return result;

  let stock = ZERO;
  for (const line of after.shipment.lines) {
    const qty = dec(line.qty);
    const unit = after.units.get(line.id)!;
    if (!line.lot || qty.isZero()) continue;
    const lineChange = unit.minus(before.units.get(line.id)!).times(qty);
    stock = stock.plus(lineChange.times(dec(line.lot.qtyOnHand)).div(qty));
    await tx.lot.update({ where: { id: line.lot.id }, data: { unitCostEgp: unit.toFixed(4) } });
  }
  stock = stock.toDecimalPlaces(2);
  await tx.shipmentCostAdjustment.create({
    data: { shipmentId, date, memo, stockEgp: stock.toFixed(2), cogsEgp: total.minus(stock).toFixed(2) },
  });
  return result;
}

export type NewCharge = {
  kind: string;
  description: string | null;
  currency: string;
  amount: string;
  /** EGP for 1 unit: on the day paid, or for an estimate, the rate expected. */
  fxRate: string | null;
  /** True when the invoice hasn't arrived and this is an estimate. */
  estimated: boolean;
  date: Date | null;
  accountId: number | null;
  /** Paid by a customs broker from money already sent to them: their sub-account under 1450. */
  advanceAccountId?: number | null;
};

/** Add a cost that was paid, or an estimate of one whose invoice hasn't come yet. */
export async function addCharge(shipmentId: number, c: NewCharge) {
  const currency = currencyCode(c.currency);
  const amount = positive(c.amount, "Amount");
  const rate = rateFor(currency, c.fxRate);
  const amountEgp = amount.times(rate).toDecimalPlaces(2);
  return db.$transaction(async (tx) => {
    const shipment = await tx.shipment.findUniqueOrThrow({ where: { id: shipmentId } });
    const date = c.date ?? today();
    const label = [c.kind, c.description].filter(Boolean).join(" · ");
    const from = c.estimated ? null : await paidFrom(tx, c, currency, amount, rate);
    // An estimate is owed from the day the goods arrive, or from today if they already have.
    const estimatedOn = shipment.arrivalDate && shipment.arrivalDate > date ? shipment.arrivalDate : date;
    await assertOpen(tx, c.estimated ? estimatedOn : date);
    return changeCosts(tx, shipmentId, date, c.estimated ? `Estimate · ${label}` : label, () =>
      tx.shipmentCharge.create({
        data: {
          shipmentId,
          kind: c.kind,
          description: c.description,
          currency,
          amount: amount.toFixed(2),
          fxRate: rate.toString(),
          amountEgp: amountEgp.toFixed(2),
          ...(c.estimated
            ? { estimated: true, estimateEgp: amountEgp.toFixed(2), estimatedOn, date: null, accountId: null }
            : { date: c.date, ...from }),
        },
      }),
    );
  });
}

/**
 * The invoice for an estimated cost has arrived and been paid. The cost becomes the actual amount.
 * In the estimate's currency, a foreign amount is valued at the rate of the estimate, the same as the
 * goods, and any difference against the rate on the day paid is an exchange gain or loss.
 * The invoice can also come in another currency than the estimate (estimated in EGP, paid in USD):
 * then there is no estimate rate in that currency, so the cost is valued at the rate on the day paid.
 */
export async function settleCharge(
  shipmentId: number,
  chargeId: number,
  p: { amount: string; currency?: string | null; fxRate: string | null; date: Date; accountId: number | null; advanceAccountId?: number | null; description: string | null },
) {
  const amount = positive(p.amount, "Amount");
  return db.$transaction(async (tx) => {
    const c = await tx.shipmentCharge.findUniqueOrThrow({ where: { id: chargeId, shipmentId } });
    if (!c.estimated) throw new UserError("This cost is already the actual amount.");
    const currency = p.currency ? currencyCode(p.currency) : c.currency;
    const changed = currency !== c.currency;
    const paidRate = rateFor(currency, p.fxRate, "Exchange rate on the day paid");
    const from = await paidFrom(tx, p, currency, amount, paidRate);
    const costRate = changed ? paidRate : dec(c.fxRate);
    const amountEgp = amount.times(costRate).toDecimalPlaces(2);
    const label = [c.kind, p.description ?? c.description].filter(Boolean).join(" · ");
    return changeCosts(tx, shipmentId, p.date, `Actual invoice · ${label}`, () =>
      tx.shipmentCharge.update({
        where: { id: chargeId },
        data: {
          estimated: false,
          currency,
          amount: amount.toFixed(2),
          fxRate: costRate.toString(),
          amountEgp: amountEgp.toFixed(2),
          paidFxRate: currency === "EGP" || paidRate.eq(costRate) ? null : paidRate.toString(),
          date: p.date,
          ...from,
          description: p.description ?? c.description,
        },
      }),
    );
  });
}

/**
 * The exchange rate on the arrival day was entered wrong. The goods are valued again at the right rate:
 * the supplier's bill in EGP moves with it (on the bill's date, so those books must be open), and the
 * change in cost is shared out on the day of the correction, as for a cost that changes after arrival:
 * batches still in stock take their share, the share for goods already sold goes to cost of sales.
 * The amount owed in the supplier's currency doesn't change, and payments keep the rate they were made at.
 */
export async function correctArrivalRate(shipmentId: number, p: { fxRate: string; date: Date }) {
  const rate = positive(p.fxRate, "Exchange rate");
  return db.$transaction(async (tx) => {
    const s = await tx.shipment.findUniqueOrThrow({ where: { id: shipmentId } });
    if (s.status !== "RECEIVED") throw new UserError("This shipment isn't received yet: change its exchange rate on the shipment itself.");
    if (s.currency === "EGP") throw new UserError("This shipment is in EGP, so it has no exchange rate to correct.");
    if (rate.eq(dec(s.fxRate))) throw new UserError("That is already the arrival rate.");
    if (s.arrivalDate && p.date < s.arrivalDate) throw new UserError("The correction can't be dated before the goods arrived.");
    await assertOpen(tx, s.invoiceDate ?? s.orderDate);
    return changeCosts(tx, shipmentId, p.date, `Arrival rate corrected · ${s.fxRate.toString()} → ${rate.toString()}`, () =>
      tx.shipment.update({ where: { id: shipmentId }, data: { fxRate: rate.toString() } }),
    );
  });
}

export async function removeCharge(shipmentId: number, chargeId: number) {
  return db.$transaction(async (tx) => {
    const c = await tx.shipmentCharge.findUniqueOrThrow({ where: { id: chargeId, shipmentId } });
    const label = [c.kind, c.description].filter(Boolean).join(" · ");
    // Its own entries leave the books, so taking it out of the goods is dated when it went in.
    await changeCosts(tx, shipmentId, c.date ?? c.estimatedOn ?? today(), `Removed · ${label}`, () => tx.shipmentCharge.delete({ where: { id: chargeId } }));
  });
}

/** What leaves the bank or cash account for a paid cost, in the charge's currency, and at what rate. */
export function chargePaid(c: { currency: string; amount: { toString(): string }; amountEgp: { toString(): string }; fxRate: { toString(): string }; paidFxRate: { toString(): string } | null }) {
  // Charges entered before currencies were added carry only their EGP amount.
  if (c.currency === "EGP") return { amount: dec(c.amountEgp), rate: new Decimal(1) };
  return { amount: dec(c.amount), rate: dec(c.paidFxRate ?? c.fxRate) };
}
