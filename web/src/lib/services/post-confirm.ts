import type Decimal from "decimal.js";
import type { T } from "@/i18n/core";
import { money } from "@/lib/format";
import { isDraftNumber } from "./invoice-numbers";

/**
 * The question asked before posting an invoice. When the customer deducts withholding tax it names
 * both amounts: the invoice total, which goes on the customer's account, and what they will actually
 * pay after deducting the tax (the tax is recorded on their payment).
 */
export function postConfirmMessage(t: T, inv: { number: string; whtRate: { toString(): string } }, totals: { total: Decimal; wht: Decimal; due: Decimal }, taxed: boolean) {
  const vars = { number: inv.number, amount: money(totals.total), kind: taxed ? t("taxed") : t("non-taxed") };
  const ask = isDraftNumber(inv.number) ? t("Post this invoice for EGP {amount}? It gets the next {kind} number.", vars) : t("Post {number} for EGP {amount}?", vars);
  if (!totals.wht.gt(0)) return ask;
  return `${ask}\n${t("The customer deducts {rate}% withholding tax ({wht}), so they will pay EGP {due}. Record the tax on their payment.", { rate: inv.whtRate.toString(), wht: money(totals.wht), due: money(totals.due) })}`;
}
