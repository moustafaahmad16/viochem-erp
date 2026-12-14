import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseInputDate } from "@/lib/dates";
import { addAccount } from "@/lib/services/chart";
import { balanceSheet, generalLedger } from "@/lib/services/gl";
import { addInvestor, addPartner, ownerAccounts, recordOwnerMoney } from "@/lib/services/owners";

// Dates in 2041 keep these entries apart from the other test files.
const d = (s: string) => parseInputDate(s)!;
const n = (v: { toString(): string }) => Number(v.toString());
let bank: number;

beforeAll(async () => {
  bank = (await db.moneyAccount.create({ data: { name: "Partners Test Bank", kind: "BANK", currency: "EGP" } })).id;
});

const base = { moneyAccountId: 0, date: d("2041-03-01"), note: null, createdBy: "test" };

describe("partner money", () => {
  it("gives a partner their own capital and current accounts", async () => {
    const [capital, current] = await addPartner("Ahmed");
    expect([capital.code.slice(0, 2), capital.name, current.code.slice(0, 2), current.name]).toEqual(["31", "Capital - Ahmed", "33", "Current account - Ahmed"]);
  });

  it("books capital paid in and a drawing as the right journal entries", async () => {
    const accounts = await ownerAccounts();
    const capital = accounts.find((a) => a.name === "Capital - Ahmed")!;
    const current = accounts.find((a) => a.name === "Current account - Ahmed")!;

    const paid = await recordOwnerMoney({ ...base, moneyAccountId: bank, kind: "CAPITAL_IN", ledgerAccountId: capital.id, amount: "500000" });
    const drawn = await recordOwnerMoney({ ...base, moneyAccountId: bank, kind: "DRAWING", ledgerAccountId: current.id, amount: "20000", note: "Family" });
    const lines = async (id: number) => (await db.journalLine.findMany({ where: { entryId: id }, orderBy: { id: "asc" } })).map((l) => [l.moneyAccountId ? "bank" : l.ledgerAccountId, n(l.debit), n(l.credit)]);

    // Capital in: the bank up, capital credited. Drawing: the partner's current account debited, the bank down.
    expect(await lines(paid.id)).toEqual([["bank", 500000, 0], [capital.id, 0, 500000]]);
    expect(await lines(drawn.id)).toEqual([[current.id, 20000, 0], ["bank", 0, 20000]]);
    expect(drawn.memo).toBe("Partner's drawing · Current account - Ahmed · Family");

    const after = await ownerAccounts();
    expect(n(after.find((a) => a.id === capital.id)!.balance)).toBe(500000);
    expect(n(after.find((a) => a.id === current.id)!.balance)).toBe(-20000);
  });

  it("uses the shared accounts when no partner is chosen, and refuses the wrong kind of account", async () => {
    const shared = await recordOwnerMoney({ ...base, moneyAccountId: bank, kind: "PARTNER_IN", ledgerAccountId: null, amount: "1000" });
    const line = await db.journalLine.findFirstOrThrow({ where: { entryId: shared.id, ledgerAccountId: { not: null } }, include: { ledgerAccount: true } });
    expect(line.ledgerAccount!.code).toBe("3300");

    const capital = (await ownerAccounts()).find((a) => a.name === "Capital - Ahmed")!;
    await expect(recordOwnerMoney({ ...base, moneyAccountId: bank, kind: "DRAWING", ledgerAccountId: capital.id, amount: "10" })).rejects.toThrow(/current account \(33xx\)/);
    await expect(recordOwnerMoney({ ...base, moneyAccountId: bank, kind: "DRAWING", ledgerAccountId: null, amount: "0" })).rejects.toThrow(/more than 0/);
  });
});

describe("sub-accounts and investors", () => {
  it("numbers sub-accounts under their main account and gives them its section", async () => {
    const parent = await addAccount({ code: "6897", name: "Test travel", section: "ADMIN" });
    const first = await addAccount({ name: "Flights", parentId: parent.id });
    const second = await addAccount({ name: "Hotels", parentId: parent.id });
    expect([first.code, first.section, second.code]).toEqual(["6897-01", "ADMIN", "6897-02"]);
    await expect(addAccount({ name: "Too deep", parentId: first.id })).rejects.toThrow(/already a sub-account/);
    const system = await db.ledgerAccount.findUniqueOrThrow({ where: { code: "1210" } });
    await expect(addAccount({ name: "Nope", parentId: system.id })).rejects.toThrow(/kept from documents/);
  });

  it("keeps each investor under 2420 and shows them rolled up in the balance sheet", async () => {
    const ali = await addInvestor("Ali");
    const sara = await addInvestor("Sara");
    expect([ali.code.startsWith("2420-"), ali.section]).toEqual([true, "CURRENT_LIABILITIES"]);
    await recordOwnerMoney({ ...base, moneyAccountId: bank, kind: "INVESTOR_IN", ledgerAccountId: ali.id, amount: "100000" });
    await recordOwnerMoney({ ...base, moneyAccountId: bank, kind: "INVESTOR_IN", ledgerAccountId: sara.id, amount: "50000" });
    await recordOwnerMoney({ ...base, moneyAccountId: bank, kind: "INVESTOR_OUT", ledgerAccountId: sara.id, amount: "5000" });
    await expect(recordOwnerMoney({ ...base, moneyAccountId: bank, kind: "INVESTOR_IN", ledgerAccountId: (await db.ledgerAccount.findUniqueOrThrow({ where: { code: "3300" } })).id, amount: "1" })).rejects.toThrow(/under 2420/);

    const bs = balanceSheet(await generalLedger(), d("2041-12-31"));
    const line = bs.currentLiabilities.lines.find((l) => l.account.code === "2420")!;
    expect(n(line.amount)).toBe(145000);
    expect(line.children.map((c) => [c.account.name, n(c.amount)])).toEqual([["Ali", 100000], ["Sara", 45000]]);
    expect(n(bs.totalAssets)).toBe(n(bs.totalLiabilities.plus(bs.totalEquity)));
  });
});
