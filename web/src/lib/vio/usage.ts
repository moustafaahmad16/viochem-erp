import Decimal from "decimal.js";
import { db } from "@/lib/db";
import { UserError } from "@/lib/services/errors";
import type { Usage } from "./adapter";

/**
 * What each model costs, in US dollars for a million tokens (Anthropic's list prices, December 2026).
 * Writing to the cache costs a quarter more than plain input; reading from it a tenth of the input price or less.
 */
export const PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
};
// A model not in the list (a fallback, or a newer one) is counted at the dearest price, never undercounted.
const UNKNOWN = { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 };

export function costOf(u: Usage): Decimal {
  const p = PRICES[u.model] ?? UNKNOWN;
  return new Decimal(u.inputTokens)
    .times(p.input)
    .plus(new Decimal(u.outputTokens).times(p.output))
    .plus(new Decimal(u.cacheReadTokens).times(p.cacheRead))
    .plus(new Decimal(u.cacheWriteTokens).times(p.cacheWrite))
    .div(1_000_000)
    .toDecimalPlaces(5);
}

/** The most Ask Vio may spend in a calendar month, in US dollars. VIO_MONTHLY_CAP_USD changes it; 50 if not set. */
export function monthlyCap(): Decimal {
  const v = Number(process.env.VIO_MONTHLY_CAP_USD);
  return new Decimal(Number.isFinite(v) && v >= 0 && process.env.VIO_MONTHLY_CAP_USD?.trim() ? v : 50);
}

/** The first moment of this month in Cairo, as a timestamp. */
export function monthStart(now = new Date()): Date {
  const [y, m] = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit" }).format(now).split("-").map(Number);
  // Midnight in Cairo, which is two or three hours ahead of UTC: start a little early rather than miss a call.
  return new Date(Date.UTC(y, m - 1, 1) - 3 * 3_600_000);
}

export async function spentThisMonth(now = new Date()): Promise<Decimal> {
  const r = await db.vioUsage.aggregate({ where: { at: { gte: monthStart(now) } }, _sum: { costUsd: true } });
  return new Decimal(r._sum.costUsd?.toString() ?? 0);
}

/** Stops before calling the AI once this month's spending has reached the cap. */
export async function checkBudget(now = new Date()): Promise<void> {
  const [spent, cap] = [await spentThisMonth(now), monthlyCap()];
  if (spent.gte(cap)) throw new UserError(`Ask Vio has used this month's budget of $${cap.toFixed(2)}. It starts again on the 1st, or an admin can raise VIO_MONTHLY_CAP_USD.`);
}

export async function recordUsage(kind: "chat" | "briefing" | "review", userId: number | null, usage: Usage[]): Promise<Decimal> {
  let total = new Decimal(0);
  for (const u of usage) {
    const cost = costOf(u);
    total = total.plus(cost);
    await db.vioUsage.create({
      data: { kind, userId, model: u.model, inputTokens: u.inputTokens, outputTokens: u.outputTokens, cacheReadTokens: u.cacheReadTokens, cacheWriteTokens: u.cacheWriteTokens, costUsd: cost.toString() },
    });
  }
  return total;
}

/** This month's spending for the Admin page: the total, and by kind of use and by model. */
export async function usageSummary(now = new Date()) {
  const rows = await db.vioUsage.findMany({ where: { at: { gte: monthStart(now) } } });
  const sum = (pick: (r: (typeof rows)[number]) => string) => {
    const m = new Map<string, { calls: number; cost: Decimal }>();
    for (const r of rows) {
      const k = pick(r);
      const e = m.get(k) ?? { calls: 0, cost: new Decimal(0) };
      e.calls++;
      e.cost = e.cost.plus(r.costUsd.toString());
      m.set(k, e);
    }
    return [...m.entries()].map(([key, v]) => ({ key, ...v })).sort((a, b) => b.cost.comparedTo(a.cost));
  };
  const spent = rows.reduce((s, r) => s.plus(r.costUsd.toString()), new Decimal(0));
  return { spent, cap: monthlyCap(), calls: rows.length, byKind: sum((r) => r.kind), byModel: sum((r) => r.model) };
}
