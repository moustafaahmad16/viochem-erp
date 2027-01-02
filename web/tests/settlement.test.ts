import Decimal from "decimal.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseInputDate } from "@/lib/dates";
import { balancesBefore, generalLedger } from "@/lib/services/gl";
import { createJournal } from "@/lib/services/journal";
import { settleAccounts, settlementReview } from "@/lib/services/settlement";
import { vatReturn } from "@/lib/services/vat";
import { deleteJournal } from "@/lib/services/journal";
import { translator } from "@/i18n/core";

// 2015 dates keep these books apart from the other test files, which share the database.
const d = (s: string) => parseInputDate(s)!;
const code = async (c: string) => `L${(await db.ledgerAccount.findUniqueOrThrow({ where: { code: c } })).id}`;
const dec = (v: number) => new Decimal(v);

async function balanceOn(day: string, c: string) {
  const s = balancesBefore(await generalLedger(), d(day)).get(c);
  return s ? Number(s.debit.minus(s.credit)) : 0;
}

beforeAll(async () => {
  // December, the only month in the system: 1,400 VAT on sales and 300 withheld by customers.
  await createJournal({
    date: d("2015-12-10"),
    memo: "December in the system",
    createdBy: null,
    lines: [
      { account: await code("1430"), debit: "300", credit: "", memo: null },
      { account: await code("3100"), debit: "1100", credit: "", memo: null },
      { account: await code("2210"), debit: "", credit: "1400", memo: null },
    ],
  });
});

// The books are read up to a day, so what is left in 2015 would show in every later test's balances.
afterAll(async () => {
  await db.journalEntry.deleteMany({ where: { date: { gte: d("2015-01-01"), lte: d("2015-12-31") } } });
});

describe("account settlement", () => {
  it("lists taxes first with what the system holds on 31 December, and leaves out accounts kept from documents", async () => {
    const r = await settlementReview(2015);
    const vat = r.rows.find((x) => x.key === "vat")!;
    expect(vat.tax).toBe(true);
    expect(Number(vat.balance)).toBe(-1400);
    expect(Number(r.rows.find((x) => x.key === "1430")!.balance)).toBe(300);
    const keys = r.rows.map((x) => x.key);
    for (const kept of ["1210", "2110", "1310", "1320", "3900", "1410", "2210", "4100"]) expect(keys).not.toContain(kept);
    expect(keys).toContain("2410");
    expect(r.done).toEqual([]);
  });

  it("brings each account to its real balance in one entry on 31 December, against opening balances", async () => {
    // Really: 9,000 VAT owed, 2,500 withheld by customers, 1,000 withheld at customs, 400 owed for tax we withheld.
    const targets = new Map([
      ["vat", dec(-9000)],
      ["1430", dec(2500)],
      ["1460", dec(1000)],
      ["2220", dec(-400)],
    ]);
    const entry = (await settleAccounts(2015, targets, "Tester"))!;
    expect(entry.number).toBe("ADJ-2015-0001");
    expect(entry.date).toEqual(d("2015-12-31"));

    const jan1 = "2016-01-01";
    const vat = (await balanceOn(jan1, "1410")) + (await balanceOn(jan1, "2210"));
    expect(vat).toBe(-9000);
    expect(await balanceOn(jan1, "1430")).toBe(2500);
    expect(await balanceOn(jan1, "1460")).toBe(1000);
    expect(await balanceOn(jan1, "2220")).toBe(-400);

    // More VAT owed goes on VAT on sales; the differences net out against 3900.
    const lines = await db.journalLine.findMany({ where: { entryId: entry.id }, include: { ledgerAccount: true } });
    const by = Object.fromEntries(lines.map((l) => [l.ledgerAccount!.code, Number(l.debit) - Number(l.credit)]));
    expect(by).toEqual({ "2210": -7600, "1430": 2200, "1460": 1000, "2220": -400, "3900": 4800 });

    // January's VAT return starts from the real balance; December shows it apart from the month's VAT.
    const gl = await generalLedger();
    const jan = vatReturn(gl, d("2016-01-01"), d("2016-01-31"));
    expect(Number(jan.opening)).toBe(9000);
    const dec15 = vatReturn(gl, d("2015-12-01"), d("2015-12-31"));
    expect(Number(dec15.net)).toBe(0);
    expect(Number(dec15.closing)).toBe(9000);
  });

  it("is done once: a second settlement is refused until the first is deleted", async () => {
    await expect(settleAccounts(2015, new Map([["1430", dec(1)]]), null)).rejects.toThrow(/already settled/);
    const r = await settlementReview(2015);
    expect(r.done.map((x) => x.number)).toEqual(["ADJ-2015-0001"]);
    await deleteJournal(r.done[0].id);
    expect(await balanceOn("2016-01-01", "1430")).toBe(300);
    // Nothing to change books nothing.
    expect(await settleAccounts(2015, new Map([["1430", dec(300)]]), null)).toBeNull();
  });

  it("refuses an account it can't settle", async () => {
    await expect(settleAccounts(2015, new Map([["1210", dec(5)]]), null)).rejects.toThrow(/can't be settled/);
  });

  it("reads in Arabic", () => {
    const t = translator("ar");
    expect(t.message("Settling the accounts to their actual balances on 31 Dec 2015")).toContain("تسوية الحسابات");
  });
});
