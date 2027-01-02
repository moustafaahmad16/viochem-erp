import Decimal from "decimal.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseInputDate } from "@/lib/dates";
import { addAsset, deleteAsset, depreciationSchedule, linkableLines } from "@/lib/services/assets";
import { CODES, generalLedger, moneyCode, totals } from "@/lib/services/gl";
import { createJournal, deleteJournal } from "@/lib/services/journal";

/**
 * A fixed asset whose purchase was already booked by hand as a journal entry (a forklift bought at
 * the end of December, say) is linked to that entry's line, so the register has it and the books
 * count it once. Dated 2012, a year no other test file uses.
 */

const d = (s: string) => parseInputDate(s)!;
const n = (v: Decimal | undefined) => Number(v?.toString() ?? 0);
const YEAR = { from: d("2012-01-01"), to: d("2012-12-31") };
let bank: number, fixedAssetsId: number, expenseId: number, expenseCode: string;

const balanceIn2012 = async (code: string) => {
  const s = totals(await generalLedger(), YEAR).get(code);
  return s ? n(s.debit.minus(s.credit)) : 0;
};
const debitLine = async (entryId: number) => (await db.journalLine.findFirstOrThrow({ where: { entryId, debit: { gt: 0 } } })).id;
const asset = { category: "Equipment", cost: "", vat: "0", accountId: null, lifeMonths: 60, salvage: "0", notes: null };

beforeAll(async () => {
  bank = (await db.moneyAccount.create({ data: { name: "FL Bank", openingBalance: 1_000_000, openingDate: d("2012-01-01") } })).id;
  fixedAssetsId = (await db.ledgerAccount.findUniqueOrThrow({ where: { code: CODES.fixedAssets } })).id;
  const expense = await db.ledgerAccount.findFirstOrThrow({ where: { section: "ADMIN", system: false, code: { not: CODES.depreciation } } });
  expenseId = expense.id;
  expenseCode = expense.code;
});

afterAll(async () => {
  await db.fixedAsset.deleteMany({ where: { name: { startsWith: "FL " } } });
  await db.journalEntry.deleteMany({ where: { memo: { startsWith: "FL " } } });
  await db.moneyAccount.delete({ where: { id: bank } });
});

describe("an asset bought through a journal entry", () => {
  it("is not bought or paid a second time when the entry already put it on fixed assets", async () => {
    const entry = await createJournal({
      date: d("2012-12-28"),
      memo: "FL Forklift bought",
      createdBy: null,
      lines: [
        { account: `L${fixedAssetsId}`, debit: "300000", credit: "0", memo: null },
        { account: `M${bank}`, debit: "0", credit: "300000", memo: null },
      ],
    });
    const lineId = await debitLine(entry.id);
    expect((await linkableLines()).find((l) => l.id === lineId)?.left.toNumber()).toBe(300000);

    // No cost typed: the line's amount is used. Paid from and VAT are ignored.
    const fl = await addAsset({ ...asset, name: "FL Forklift", acquiredOn: d("2012-12-28"), accountId: bank, vat: "42000", journalLineId: lineId });
    expect(n(new Decimal(fl.cost.toString()))).toBe(300000);
    expect(fl.accountId).toBeNull();
    expect(n(new Decimal(fl.vat.toString()))).toBe(0);

    // Counted once: 300,000 on 1510, paid once from the bank. December is charged: 300,000 / 60.
    expect(await balanceIn2012(CODES.fixedAssets)).toBe(300000);
    expect(await balanceIn2012(moneyCode({ id: bank, kind: "BANK" }))).toBe(1_000_000 - 300000);
    expect(await balanceIn2012(CODES.depreciationToDate)).toBe(-5000);
    const gl = await generalLedger();
    expect(gl.entries.filter((e) => e.ref === fl.number && /^Asset bought/.test(e.memo))).toHaveLength(0);

    // The whole line is claimed now, so it isn't offered again, and the entry can't be deleted under it.
    expect((await linkableLines()).some((l) => l.id === lineId)).toBe(false);
    await expect(addAsset({ ...asset, name: "FL Again", cost: "1000", acquiredOn: d("2012-12-28"), journalLineId: lineId })).rejects.toThrow(/has EGP 0.00 left to link/);
    await expect(deleteJournal(entry.id)).rejects.toThrow(/books the purchase of .*FL Forklift/);

    // Removing the asset frees the entry again.
    await deleteAsset(fl.id);
    await deleteJournal(entry.id);
    expect(await db.journalEntry.findUnique({ where: { id: entry.id } })).toBeNull();
  });

  it("moves a cost booked as an expense to fixed assets, on the entry's date", async () => {
    const entry = await createJournal({
      date: d("2012-12-30"),
      memo: "FL Forklift booked as an expense",
      createdBy: null,
      lines: [
        { account: `L${expenseId}`, debit: "120000", credit: "0", memo: null },
        { account: `M${bank}`, debit: "0", credit: "120000", memo: null },
      ],
    });
    const fl = await addAsset({ ...asset, name: "FL Forklift 2", cost: "120000", acquiredOn: d("2012-12-30"), journalLineId: await debitLine(entry.id) });

    // The expense is taken back and the cost sits on 1510; the bank paid it once.
    expect(await balanceIn2012(expenseCode)).toBe(0);
    expect(await balanceIn2012(CODES.fixedAssets)).toBe(120000);
    expect(await balanceIn2012(moneyCode({ id: bank, kind: "BANK" }))).toBe(1_000_000 - 120000);
    const move = (await generalLedger()).entries.find((e) => e.ref === fl.number && /^Asset bought/.test(e.memo))!;
    expect(move.date).toEqual(d("2012-12-30"));
    expect(move.memo).toBe(`Asset bought · FL Forklift 2 · ${entry.number}`);
    await deleteAsset(fl.id);
  });

  it("refuses the bank line, and can start depreciating the month after", async () => {
    const entry = await createJournal({
      date: d("2012-12-31"),
      memo: "FL Forklift 3",
      createdBy: null,
      lines: [
        { account: `L${fixedAssetsId}`, debit: "60000", credit: "0", memo: null },
        { account: `M${bank}`, debit: "0", credit: "60000", memo: null },
      ],
    });
    const bankLine = (await db.journalLine.findFirstOrThrow({ where: { entryId: entry.id, credit: { gt: 0 } } })).id;
    await expect(addAsset({ ...asset, name: "FL Bank line", cost: "60000", acquiredOn: d("2012-12-31"), journalLineId: bankLine })).rejects.toThrow(/debit line/);

    const fl = await addAsset({ ...asset, name: "FL Forklift 3", acquiredOn: d("2012-12-31"), depreciateFrom: d("2013-01-01"), journalLineId: await debitLine(entry.id) });
    expect(await balanceIn2012(CODES.depreciationToDate)).toBe(0);
    expect(depreciationSchedule(fl, d("2013-02-28")).map((r) => [r.date, n(r.amount)])).toEqual([[d("2013-01-31"), 1000], [d("2013-02-28"), 1000]]);
    await expect(addAsset({ ...asset, name: "FL Early", cost: "1", acquiredOn: d("2012-12-31"), depreciateFrom: d("2012-11-01") })).rejects.toThrow(/before the month it was bought/);
  });
});
