import Decimal from "decimal.js";
import { db } from "@/lib/db";
import { money } from "@/lib/format";
import { customerAccounts, supplierAccounts } from "./accounts";
import { UserError } from "./errors";
import { assertOpen } from "./lock";
import { nextNumber } from "./numbering";

/**
 * A company VIOCHEM both sells to and buys from has a customer record and a supplier record, linked
 * to each other. Their balances show side by side, and part of what they owe VIOCHEM can be set
 * against what VIOCHEM owes them (مقاصة). That only ever happens when someone enters it here: no
 * balance is ever offset on its own.
 */

/** Link a customer to the supplier record of the same company, or unlink them with null. */
export async function linkSupplier(customerId: number, supplierId: number | null) {
  if (supplierId === null) {
    await db.customer.update({ where: { id: customerId }, data: { supplierId: null } });
    return;
  }
  const supplier = await db.supplier.findUnique({ where: { id: supplierId }, include: { customer: true } });
  if (!supplier) throw new UserError("Choose a supplier.");
  if (supplier.customer && supplier.customer.id !== customerId) throw new UserError(`${supplier.name} is already linked to the customer ${supplier.customer.name}.`);
  await db.customer.update({ where: { id: customerId }, data: { supplierId } });
}

export type OffsetInput = { date: Date; currency: string; amount: string; fxRate: string; notes: string | null };

/**
 * Set part of what the customer owes against what VIOCHEM owes the same company as a supplier,
 * numbered OFS-YYYY-0001. `amount` is taken off the supplier's account in `currency`; the customer is
 * settled by its value in EGP at `fxRate`. It can't be more than either side owes today.
 */
export async function recordOffset(customerId: number, p: OffsetInput) {
  const customer = await db.customer.findUnique({ where: { id: customerId }, include: { supplier: true } });
  if (!customer) throw new UserError("Customer not found.");
  if (!customer.supplier) throw new UserError("Link this customer to their supplier record first.");
  const supplierId = customer.supplier.id;
  const currency = p.currency.toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new UserError("Choose a currency.");
  const amount = new Decimal(p.amount);
  if (amount.lte(0)) throw new UserError("Amount must be more than 0.");
  if (amount.decimalPlaces() > 2) throw new UserError("Amount can have at most 2 decimals.");
  const fxRate = currency === "EGP" ? new Decimal(1) : new Decimal(p.fxRate || 0);
  if (fxRate.lte(0)) throw new UserError("Exchange rate must be more than 0.");
  const amountEgp = amount.times(fxRate).toDecimalPlaces(2);

  const [[cust], [supp]] = await Promise.all([customerAccounts({ id: customerId }), supplierAccounts({ id: supplierId })]);
  const owedByThem = cust.balance;
  const owedToThem = supp.accounts.find((a) => a.currency === currency)?.balance ?? new Decimal(0);
  if (owedByThem.lte(0)) throw new UserError(`${customer.name} owes nothing as a customer, so there is nothing to offset.`);
  if (owedToThem.lte(0)) throw new UserError(`Nothing is owed to ${customer.supplier.name} in ${currency}, so there is nothing to offset.`);
  if (amountEgp.gt(owedByThem)) throw new UserError(`EGP ${money(amountEgp)} is more than ${customer.name} owes as a customer (EGP ${money(owedByThem)}).`);
  if (amount.gt(owedToThem)) throw new UserError(`${currency} ${money(amount)} is more than you owe ${customer.supplier.name} (${currency} ${money(owedToThem)}).`);

  return db.$transaction(async (tx) => {
    await assertOpen(tx, p.date);
    return tx.offset.create({
      data: {
        number: await nextNumber(tx, "OFS", p.date),
        date: p.date,
        customerId,
        supplierId,
        currency,
        amount: amount.toString(),
        fxRate: fxRate.toString(),
        amountEgp: amountEgp.toString(),
        notes: p.notes,
      },
    });
  });
}

export async function deleteOffset(id: number) {
  await db.$transaction(async (tx) => {
    const o = await tx.offset.findUnique({ where: { id } });
    if (!o) return;
    await assertOpen(tx, o.date);
    await tx.offset.delete({ where: { id } });
  });
}
