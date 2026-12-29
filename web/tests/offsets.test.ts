import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseInputDate } from "@/lib/dates";
import { customerAccounts, supplierAccounts } from "@/lib/services/accounts";
import { CODES, generalLedger } from "@/lib/services/gl";
import { deleteOffset, linkSupplier, recordOffset } from "@/lib/services/offsets";

// A company that is both a customer and a supplier: its two balances are set against each other only by hand.
const d = (s: string) => parseInputDate(s)!;
const n = (v: { toString(): string }) => Number(v.toString());

let customer: number, local: number, foreign: number, otherCustomer: number;

beforeAll(async () => {
  customer = (await db.customer.create({ data: { name: "Offset Trading Co", openingBalance: 10000, openingBalanceDate: d("2025-01-01") } })).id;
  otherCustomer = (await db.customer.create({ data: { name: "Offset Importer", openingBalance: 8000, openingBalanceDate: d("2025-01-01") } })).id;
  local = (await db.supplier.create({ data: { name: "Offset Trading Co (supplier)", currency: "EGP", openingBalance: 4000, openingBalanceDate: d("2025-01-01") } })).id;
  foreign = (await db.supplier.create({ data: { name: "Offset Importer (supplier)", currency: "USD", openingBalance: 1000, openingBalanceDate: d("2025-01-01"), openingFxRate: 48 } })).id;
});

const egp = (amount: string) => ({ date: d("2025-02-01"), currency: "EGP", amount, fxRate: "1", notes: null });

describe("offsets between a customer and a supplier", () => {
  it("needs the two records linked first, and offsets nothing on its own", async () => {
    await expect(recordOffset(customer, egp("1000"))).rejects.toThrow(/Link this customer/);
    await linkSupplier(customer, local);
    const [c] = await customerAccounts({ id: customer });
    const [s] = await supplierAccounts({ id: local });
    expect(n(c.balance)).toBe(10000);
    expect(n(s.accounts[0].balance)).toBe(4000);
  });

  it("won't link a supplier that belongs to another customer", async () => {
    await expect(linkSupplier(otherCustomer, local)).rejects.toThrow(/already linked to the customer Offset Trading Co/);
  });

  it("takes the amount off both balances, in EGP", async () => {
    const o = await recordOffset(customer, { ...egp("3000"), notes: "Agreed by phone" });
    expect(o.number).toBe("OFS-2025-0001");
    const [c] = await customerAccounts({ id: customer });
    const [s] = await supplierAccounts({ id: local });
    expect(n(c.balance)).toBe(7000);
    expect(n(s.accounts[0].balance)).toBe(1000);
    expect(c.statement.at(-1)).toMatchObject({ label: "OFS-2025-0001", detail: "Offset against supplier Offset Trading Co (supplier) · Agreed by phone" });
    expect(s.accounts[0].statement.at(-1)).toMatchObject({ label: "OFS-2025-0001", detail: "Offset against customer Offset Trading Co · Agreed by phone" });

    const gl = await generalLedger();
    const entry = gl.entries.find((e) => e.ref === o.number)!;
    const by = (code: string) => entry.lines.filter((l) => l.code === code).reduce((sum, l) => sum + n(l.debit) - n(l.credit), 0);
    expect(by(CODES.suppliers)).toBe(3000);
    expect(by(CODES.customers)).toBe(-3000);
  });

  it("can't offset more than either side owes", async () => {
    await expect(recordOffset(customer, egp("1500"))).rejects.toThrow(/more than you owe Offset Trading Co \(supplier\) \(EGP 1,000.00\)/);
    await expect(recordOffset(customer, { ...egp("100"), currency: "USD", fxRate: "50" })).rejects.toThrow(/Nothing is owed to .* in USD/);
    await expect(recordOffset(customer, egp("0"))).rejects.toThrow(/more than 0/);
  });

  it("values a foreign supplier balance at the day's rate and books the rate difference", async () => {
    await linkSupplier(otherCustomer, foreign);
    await expect(recordOffset(otherCustomer, { ...egp("200"), currency: "USD", fxRate: "50" })).rejects.toThrow(/EGP 10,000.00 is more than Offset Importer owes/);
    const o = await recordOffset(otherCustomer, { ...egp("100"), currency: "USD", fxRate: "50" });
    expect(n(o.amountEgp)).toBe(5000);
    const [c] = await customerAccounts({ id: otherCustomer });
    const [s] = await supplierAccounts({ id: foreign });
    expect(n(c.balance)).toBe(3000);
    expect(n(s.accounts[0].balance)).toBe(900);

    const gl = await generalLedger();
    const entry = gl.entries.find((e) => e.ref === o.number)!;
    const by = (code: string) => entry.lines.filter((l) => l.code === code).reduce((sum, l) => sum + n(l.debit) - n(l.credit), 0);
    // USD 100 was booked at 48, so 4,800 comes off suppliers; the customer is settled by 5,000.
    expect(by(CODES.suppliers)).toBe(4800);
    expect(by(CODES.customers)).toBe(-5000);
    expect(by(CODES.fx)).toBe(200);
    expect(entry.lines.reduce((sum, l) => sum + n(l.debit) - n(l.credit), 0)).toBeCloseTo(0);
  });

  it("undoes an offset when it is deleted, and unlinking keeps saved offsets", async () => {
    const o = await db.offset.findFirstOrThrow({ where: { customerId: customer } });
    await linkSupplier(customer, null);
    let [c] = await customerAccounts({ id: customer });
    expect(n(c.balance)).toBe(7000);
    await deleteOffset(o.id);
    [c] = await customerAccounts({ id: customer });
    expect(n(c.balance)).toBe(10000);
  });
});
