import Decimal from "decimal.js";
import type { PaymentMethod } from "@prisma/client";
import { db } from "@/lib/db";
import { activeAccount, amountInAccount } from "./banking";
import { UserError } from "./errors";
import { assertOpen } from "./lock";
import { nextNumber } from "./numbering";

export const METHODS: PaymentMethod[] = ["BANK_TRANSFER", "CASH", "CHEQUE"];

type Common = { date: Date; amount: string; method: PaymentMethod; reference: string | null; notes: string | null; accountId: number | null };

function checkCommon(p: Common, { allowZero = false } = {}) {
  const amount = new Decimal(p.amount);
  if (amount.lt(0) || (!allowZero && amount.isZero())) throw new UserError("Amount must be more than 0.");
  if (!METHODS.includes(p.method)) throw new UserError("Choose how it was paid.");
}

function nonNegative(v: string | undefined, what: string) {
  const d = new Decimal(v || 0);
  if (d.lt(0)) throw new UserError(`${what} can't be negative.`);
  if (d.decimalPlaces() > 2) throw new UserError(`${what} can have at most 2 decimals.`);
  return d;
}

/**
 * Money received from a customer, numbered RCV-YYYY-0001. Besides the money, the customer may have
 * deducted withholding tax (they pay it to the tax authority for VIOCHEM and send a certificate),
 * and part of what they owed may be written off. All three settle what they owe.
 * A negative write-off closes a small credit instead: the customer paid a little more than they
 * owed and won't get it back (a rounded transfer). It can't be more than they have paid in advance.
 */
export async function recordCustomerPayment(customerId: number, p: Common & { invoiceId: number | null; wht?: string; writeOff?: string }) {
  checkCommon(p, { allowZero: true });
  const wht = nonNegative(p.wht, "Withholding tax");
  const writeOff = new Decimal(p.writeOff || 0);
  if (writeOff.decimalPlaces() > 2) throw new UserError("Amount written off can have at most 2 decimals.");
  if (new Decimal(p.amount).plus(wht).plus(writeOff).isZero()) throw new UserError("Enter the amount received, the tax deducted or the amount written off.");
  if (!writeOff.isZero() && !p.notes?.trim()) throw new UserError("Say why the amount is written off, in the notes.");
  if (writeOff.isNeg()) {
    if (new Decimal(p.amount).gt(0) || wht.gt(0)) throw new UserError("Close a credit on its own, with no money received or tax deducted.");
    const { customerAccounts } = await import("./accounts");
    const [acc] = await customerAccounts({ id: customerId });
    const credit = acc ? acc.balance.neg() : new Decimal(0);
    if (credit.lte(0)) throw new UserError("This customer has no credit to close.");
    if (writeOff.neg().gt(credit)) throw new UserError(`This customer's credit is only EGP ${credit.toFixed(2)}.`);
  }
  if (p.invoiceId) {
    const inv = await db.invoice.findUnique({ where: { id: p.invoiceId } });
    if (!inv || inv.customerId !== customerId) throw new UserError("That invoice is for a different customer.");
    if (inv.status !== "POSTED") throw new UserError(`${inv.number} isn't posted, so it can't be paid.`);
    if (wht.gt(0) && inv.whtAtPosting) throw new UserError(`The withholding tax on ${inv.number} was already booked when it was posted. Enter only the money received.`);
  }
  return db.$transaction(async (tx) => {
    await assertOpen(tx, p.date);
    await activeAccount(tx, p.accountId, { egpOnly: true });
    return tx.customerPayment.create({ data: { ...p, wht: wht.toString(), writeOff: writeOff.toString(), customerId, number: await nextNumber(tx, "RCV", p.date) } });
  });
}

/** Money paid to a supplier, numbered PAY-YYYY-0001. fxRate is EGP for one unit of the currency. */
export async function recordSupplierPayment(supplierId: number, p: Common & { shipmentId: number | null; currency: string; fxRate: string; wht?: string }) {
  checkCommon(p);
  const currency = p.currency.toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new UserError("Choose a currency.");
  // Withholding tax applies to local suppliers, paid in EGP.
  const wht = nonNegative(p.wht, "Withholding tax");
  if (wht.gt(0) && currency !== "EGP") throw new UserError("Withholding tax is only kept back from payments in EGP.");
  const fxRate = currency === "EGP" ? "1" : p.fxRate;
  if (new Decimal(fxRate).lte(0)) throw new UserError("Exchange rate must be more than 0.");
  if (p.shipmentId) {
    const sh = await db.shipment.findUnique({ where: { id: p.shipmentId } });
    if (!sh || sh.supplierId !== supplierId) throw new UserError("That shipment is from a different supplier.");
    if (sh.currency !== currency) throw new UserError(`${sh.ref} is billed in ${sh.currency}, so pay it in ${sh.currency}.`);
  }
  return db.$transaction(async (tx) => {
    await assertOpen(tx, p.date);
    const account = await activeAccount(tx, p.accountId);
    if (account) amountInAccount(account, currency, p.amount, fxRate);
    return tx.supplierPayment.create({ data: { ...p, wht: wht.toString(), currency, fxRate, supplierId, number: await nextNumber(tx, "PAY", p.date) } });
  });
}

export async function deleteCustomerPayment(id: number) {
  await db.$transaction(async (tx) => {
    const p = await tx.customerPayment.findUnique({ where: { id } });
    if (!p) return;
    await assertOpen(tx, p.date);
    await tx.customerPayment.delete({ where: { id } });
  });
}

export async function deleteSupplierPayment(id: number) {
  await db.$transaction(async (tx) => {
    const p = await tx.supplierPayment.findUnique({ where: { id } });
    if (!p) return;
    await assertOpen(tx, p.date);
    await tx.supplierPayment.delete({ where: { id } });
  });
}

/** What a payment settles of what the customer owes: the money, the tax they deducted and anything written off. */
export const customerSettled = (p: { amount: { toString(): string }; wht: { toString(): string }; writeOff: { toString(): string } }) =>
  new Decimal(p.amount.toString()).plus(p.wht.toString()).plus(p.writeOff.toString());

/** What a payment settles of what VIOCHEM owes the supplier, in the payment's currency: the money and the tax kept back. */
export const supplierSettled = (p: { amount: { toString(): string }; wht: { toString(): string } }) => new Decimal(p.amount.toString()).plus(p.wht.toString());
