import { describe, expect, it } from "vitest";
import { translator } from "@/i18n/core";
import { invoiceTotals } from "@/lib/costing";
import { postConfirmMessage } from "@/lib/services/post-confirm";
import { draftNumber } from "@/lib/services/invoice-numbers";

// 1,150 before VAT, 14% VAT 161, total 1,311; the customer deducts 1% (11.50) and pays 1,299.50.
const totals = invoiceTotals([{ qty: 1, unitPrice: 1150 }], 14, 1);

describe("asking before posting an invoice", () => {
  it("names the total and what the customer pays after withholding tax", () => {
    expect(totals.total.toFixed(2)).toBe("1311.00");
    expect(totals.due.toFixed(2)).toBe("1299.50");
    const en = postConfirmMessage(translator("en"), { number: draftNumber(7), whtRate: 1 }, totals, true);
    expect(en).toContain("EGP 1,311.00");
    expect(en).toContain("1% withholding tax (11.50)");
    expect(en).toContain("they will pay EGP 1,299.50");
    const ar = postConfirmMessage(translator("ar"), { number: "INV-0042", whtRate: 1 }, totals, true);
    expect(ar).toContain("ترحيل INV-0042 بمبلغ 1,311.00");
    expect(ar).toContain("فيدفع 1,299.50");
  });

  it("asks only about the total when there is no withholding tax", () => {
    const plain = invoiceTotals([{ qty: 1, unitPrice: 1150 }], 14, 0);
    expect(postConfirmMessage(translator("en"), { number: "INV-0042", whtRate: 0 }, plain, true)).toBe("Post INV-0042 for EGP 1,311.00?");
  });
});
