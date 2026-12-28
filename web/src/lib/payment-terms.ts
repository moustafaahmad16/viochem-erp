import { UserError } from "@/lib/services/errors";

/** How a shipment's supplier is paid: before the goods ship, or on credit by a set day. */
export const PAYMENT_TERMS = ["ADVANCE", "CREDIT"] as const;
export type PaymentTerms = (typeof PAYMENT_TERMS)[number];

/**
 * Checks the payment terms chosen for a shipment and works out the day it is due.
 * Paid in advance is due on the order date. On credit needs the day, on or after the order date.
 * Shipments made before terms were asked for have none: `optional` lets those be saved as they are.
 */
export function shipmentTerms(
  terms: string | null,
  dueDate: Date | null,
  orderDate: Date,
  { optional = false } = {},
): { paymentTerms: PaymentTerms | null; dueDate: Date | null } {
  if (!terms) {
    if (optional) return { paymentTerms: null, dueDate };
    throw new UserError("Choose how the supplier is paid: in advance or on credit.");
  }
  if (!PAYMENT_TERMS.includes(terms as never)) throw new UserError("Choose how the supplier is paid: in advance or on credit.");
  if (terms === "ADVANCE") return { paymentTerms: "ADVANCE", dueDate: orderDate };
  if (!dueDate) throw new UserError("Enter the day payment is due on credit.");
  if (dueDate < orderDate) throw new UserError("The payment due date can't be before the order date.");
  return { paymentTerms: "CREDIT", dueDate };
}
