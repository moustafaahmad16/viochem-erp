import Decimal from "decimal.js";
import { db } from "@/lib/db";
import { today } from "@/lib/dates";
import { balanceSheet, CODES, generalLedger, incomeStatement, SECTIONS, totals, trialBalance, type GlEntry, type GlLine, type Ledger } from "./gl";
import { UserError } from "./errors";
import { closedThrough, setClosedThrough } from "./lock";

/**
 * Closing a year, on one page. The books close a year by themselves: on 1 January the income and
 * expense accounts of the year before are closed into retained earnings (see withYearEnds in gl.ts).
 * What people do is finish the year's documents, check the figures, and then lock the year so the
 * closing can no longer change. This gathers what is still open in a year, what the closing entry
 * is (or will be), and the checks that show it went through.
 */

const ZERO = new Decimal(0);
const SHOWN = 8;

export type YearEndDoc = { label: string; date: Date; href: string; detail?: string };
export type YearEndCheck = {
  key: "draftInvoices" | "draftCredits" | "openDeliveries" | "arrivedNotReceived" | "estimatedCharges" | "chequesIn" | "chequesOut" | "ledgerWarnings";
  /** Must be cleared before the year is locked, or only worth a look. */
  level: "fix" | "look";
  count: number;
  docs: YearEndDoc[];
  messages?: string[];
};

export const yearStart = (y: number) => new Date(Date.UTC(y, 0, 1));
export const yearEndDay = (y: number) => new Date(Date.UTC(y, 11, 31));

/**
 * The years worth closing: this year and each earlier one the books have anything in, latest first.
 * The year shown first is this one. From January to March, while last year is usually being
 * closed, it is last year instead, if it had income or expenses and isn't locked yet.
 */
export function yearsOf(gl: Ledger, closed: Date | null, now = today()) {
  const current = now.getUTCFullYear();
  const first = gl.entries.find((e) => e.kind !== "carry")?.date.getUTCFullYear() ?? current;
  const years: number[] = [];
  for (let y = current; y >= Math.min(first, current) && years.length < 6; y--) years.push(y);
  const last = current - 1;
  const lastHasProfit = gl.entries.some((e) => e.kind === "closing" && e.date.getTime() === yearEndDay(last).getTime());
  const closingSeason = now.getUTCMonth() < 3;
  const shown = closingSeason && lastHasProfit && !(closed && closed >= yearEndDay(last)) ? last : current;
  return { years, shown };
}

/** The year asked for when the books have it, otherwise the one to show first. */
export async function yearEndReview(asked: number | null, now = today()) {
  const [gl, closed] = await Promise.all([generalLedger(), closedThrough()]);
  const { years, shown } = yearsOf(gl, closed, now);
  const year = asked !== null && years.includes(asked) ? asked : shown;
  const start = yearStart(year);
  const end = yearEndDay(year);
  const ended = now > end;
  const inYear = { gte: start, lte: end };

  const [drafts, credits, deliveries, arrived, estimated, chequesIn, chequesOut] = await Promise.all([
    db.invoice.findMany({ where: { status: "DRAFT", date: inYear }, include: { customer: true }, orderBy: { date: "asc" } }),
    db.creditNote.findMany({ where: { status: "DRAFT", date: inYear }, include: { customer: true }, orderBy: { date: "asc" } }),
    db.deliveryNote.findMany({ where: { status: "OPEN", date: inYear }, include: { customer: true }, orderBy: { date: "asc" } }),
    db.shipment.findMany({ where: { status: { not: "RECEIVED" }, arrivalDate: { lte: end } }, include: { supplier: true }, orderBy: { arrivalDate: "asc" } }),
    db.shipmentCharge.findMany({ where: { estimated: true, shipment: { OR: [{ invoiceDate: inYear }, { invoiceDate: null, orderDate: inYear }] } }, include: { shipment: true }, orderBy: { id: "asc" } }),
    db.cheque.findMany({ where: { direction: "RECEIVED", status: { in: ["PENDING", "DEPOSITED"] }, dueDate: { lte: end } }, include: { customer: true }, orderBy: { dueDate: "asc" } }),
    db.cheque.findMany({ where: { direction: "ISSUED", status: "PENDING", dueDate: { lte: end } }, include: { supplier: true }, orderBy: { dueDate: "asc" } }),
  ]);

  const docs = <T,>(rows: T[], f: (r: T) => YearEndDoc) => rows.slice(0, SHOWN).map(f);
  const checks: YearEndCheck[] = [
    { key: "draftInvoices", level: "fix", count: drafts.length, docs: docs(drafts, (i) => ({ label: i.number, date: i.date, href: `/invoices/${i.id}`, detail: i.customer.name })) },
    { key: "draftCredits", level: "fix", count: credits.length, docs: docs(credits, (c) => ({ label: c.number, date: c.date, href: `/credit-notes/${c.id}`, detail: c.customer.name })) },
    { key: "openDeliveries", level: "fix", count: deliveries.length, docs: docs(deliveries, (n) => ({ label: n.number, date: n.date, href: `/delivery-notes/${n.id}`, detail: n.customer.name })) },
    { key: "arrivedNotReceived", level: "fix", count: arrived.length, docs: docs(arrived, (s) => ({ label: s.ref, date: s.arrivalDate!, href: `/shipments/${s.id}`, detail: s.supplier.name })) },
    { key: "chequesIn", level: "fix", count: chequesIn.length, docs: docs(chequesIn, (c) => ({ label: c.chequeNo, date: c.dueDate, href: `/cheques/${c.id}`, detail: c.customer?.name })) },
    { key: "chequesOut", level: "fix", count: chequesOut.length, docs: docs(chequesOut, (c) => ({ label: c.chequeNo, date: c.dueDate, href: `/cheques/${c.id}`, detail: c.supplier?.name })) },
    { key: "estimatedCharges", level: "look", count: estimated.length, docs: docs(estimated, (c) => ({ label: c.shipment.ref, date: c.shipment.invoiceDate ?? c.shipment.orderDate, href: `/shipments/${c.shipmentId}`, detail: c.kind })) },
    { key: "ledgerWarnings", level: "fix", count: gl.warnings.length, docs: [], messages: gl.warnings.slice(0, SHOWN) },
  ];

  // The year's figures, before its closing.
  const pl = incomeStatement(gl, start, end);
  const tb = trialBalance(gl, end, start);
  const bs = balanceSheet(gl, end);
  const balanced = tb.debit.eq(tb.credit) && bs.totalAssets.eq(bs.totalLiabilities.plus(bs.totalEquity));

  // Once the year has ended the books hold its closing entry; until then, what it would be today.
  const booked: GlEntry | undefined = gl.entries.find((e) => e.kind === "closing" && e.date.getTime() === end.getTime());
  const sums = totals(gl, { from: start, to: end, closing: false });
  const preview: GlLine[] = gl.accounts
    .filter((a) => SECTIONS[a.section].statement === "income")
    .map((a) => {
      const v = (sums.get(a.code)?.debit ?? ZERO).minus(sums.get(a.code)?.credit ?? ZERO).neg();
      return { code: a.code, debit: v.gt(0) ? v : ZERO, credit: v.lt(0) ? v.neg() : ZERO };
    })
    .filter((l) => !l.debit.isZero() || !l.credit.isZero());
  const closingLines = booked?.lines ?? (preview.length ? [...preview, { code: CODES.retained, debit: pl.netProfit.lt(0) ? pl.netProfit.neg() : ZERO, credit: pl.netProfit.gt(0) ? pl.netProfit : ZERO }] : []);

  // How the next year starts: its income and expenses at zero, retained earnings holding this year's result.
  const next = ended ? trialBalance(gl, new Date(Date.UTC(year + 1, 0, 1)), new Date(Date.UTC(year + 1, 0, 1))) : null;
  const retainedOpening = next?.rows.find((r) => r.account.code === CODES.retained);
  const nextBs = ended ? balanceSheet(gl, new Date(Date.UTC(year + 1, 0, 1))) : null;

  // Each bank and cash box on the last day, to tick off against its statement.
  const atEnd = totals(gl, { to: end });
  const money = gl.accounts
    .filter((a) => a.moneyAccountId)
    .map((a) => ({ id: a.moneyAccountId!, code: a.code, name: a.name, currency: a.currency ?? "EGP", balance: (atEnd.get(a.code)?.debit ?? ZERO).minus(atEnd.get(a.code)?.credit ?? ZERO) }))
    .filter((m) => !m.balance.isZero());

  const locked = !!closed && closed >= end;

  return {
    year,
    start,
    end,
    ended,
    closed,
    locked,
    years,
    checks,
    toFix: checks.filter((c) => c.level === "fix").reduce((n, c) => n + c.count, 0),
    figures: {
      revenue: pl.revenue.total.plus(pl.otherIncome.total),
      costs: pl.costOfSales.total.plus(pl.selling.total).plus(pl.admin.total).plus(pl.finance.total).plus(pl.incomeTax.total),
      netProfit: pl.netProfit,
      balanced,
    },
    money,
    names: new Map(gl.accounts.map((a) => [a.code, a.name])),
    closing: { booked: !!booked, lines: closingLines },
    after: next && {
      incomeLeft: next.rows.filter((r) => SECTIONS[r.account.section].statement === "income" && !(r.opening.debit.isZero() && r.opening.credit.isZero())).length,
      retainedOpening: retainedOpening ? retainedOpening.opening.credit.minus(retainedOpening.opening.debit) : ZERO,
      earlierProfit: nextBs!.earlierProfit,
    },
  };
}

export type YearEndReview = Awaited<ReturnType<typeof yearEndReview>>;

/** Lock a year that has ended: nothing dated in it, or before it, can change after this. */
export async function closeYear(year: number, now = today()) {
  const end = yearEndDay(year);
  if (!(now > end)) throw new UserError(`${year} hasn't ended yet. Lock it from 1 January ${year + 1}.`);
  const closed = await closedThrough();
  if (closed && closed >= end) return closed;
  await setClosedThrough(end);
  return end;
}
