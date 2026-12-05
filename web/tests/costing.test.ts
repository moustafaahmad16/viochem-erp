import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";
import { invoiceTotals, landedUnitCosts, pickLots } from "@/lib/costing";
import { firstInvalid, isValidCas, isValidHsCode, normalizeCas, normalizeCasList, splitList } from "@/lib/chemistry";
import { formatDate, monthRange, monthsSince, parseInputDate, shipmentDateProblem } from "@/lib/dates";

describe("landed cost", () => {
  it("spreads charges by goods value", () => {
    const costs = landedUnitCosts(
      [
        { id: 1, qty: 100, unitPrice: 10 }, // 1000 USD -> 50,000 EGP
        { id: 2, qty: 50, unitPrice: 60 }, //  3000 USD -> 150,000 EGP
      ],
      50,
      [10000, 10000],
    );
    expect(costs.get(1)!.toNumber()).toBe(550); // 500 + 5,000/100
    expect(costs.get(2)!.toNumber()).toBe(3300); // 3000 + 15,000/50
  });

  it("spreads charges by quantity", () => {
    const costs = landedUnitCosts(
      [
        { id: 1, qty: 100, unitPrice: 10 },
        { id: 2, qty: 100, unitPrice: 30 },
      ],
      1,
      [2000],
      "QUANTITY",
    );
    expect(costs.get(1)!.toNumber()).toBe(20);
    expect(costs.get(2)!.toNumber()).toBe(40);
  });

  it("works with no charges", () => {
    expect(landedUnitCosts([{ id: 1, qty: 3, unitPrice: 2 }], 48.5, []).get(1)!.toNumber()).toBe(97);
  });
});

describe("picking lots", () => {
  const d = (s: string) => new Date(`${s}T00:00:00Z`);
  const lots = [
    { id: 1, qtyOnHand: 10, expiryDate: null, receivedDate: d("2026-01-01") },
    { id: 2, qtyOnHand: 5, expiryDate: d("2027-06-01"), receivedDate: d("2026-03-01") },
    { id: 3, qtyOnHand: 5, expiryDate: d("2027-01-01"), receivedDate: d("2026-05-01") },
  ];

  it("takes earliest expiry first", () => {
    expect(pickLots(lots, 7)!.map((p) => [p.lotId, p.qty.toNumber()])).toEqual([
      [3, 5],
      [2, 2],
    ]);
  });

  it("uses lots without expiry last", () => {
    expect(pickLots(lots, 12)!.map((p) => p.lotId)).toEqual([3, 2, 1]);
  });

  it("refuses when stock is short", () => {
    expect(pickLots(lots, 20.001)).toBeNull();
  });
});

describe("invoice totals", () => {
  it("adds 14% VAT", () => {
    const t = invoiceTotals([{ qty: 25, unitPrice: 480 }], 14);
    expect([t.net.toNumber(), t.vat.toNumber(), t.total.toNumber()]).toEqual([12000, 1680, 13680]);
  });

  it("rounds to piasters", () => {
    expect(invoiceTotals([{ qty: 3, unitPrice: new Decimal("333.3333") }], 14).vat.toNumber()).toBe(140);
  });
});

describe("dates", () => {
  it("shows dates with a month name", () => {
    expect(formatDate(parseInputDate("2026-03-04"))).toBe("04 Mar 2026");
  });

  it("rejects impossible dates", () => {
    expect(() => parseInputDate("2026-02-30")).toThrow();
    expect(() => parseInputDate("04/03/2026")).toThrow();
    expect(parseInputDate("")).toBeNull();
  });

  it("checks shipment date order", () => {
    const d = (s: string) => parseInputDate(s);
    expect(shipmentDateProblem(d("2026-05-10"), d("2026-05-01"), null)).toMatch(/before/);
    expect(shipmentDateProblem(d("2026-05-01"), d("2026-05-20"), d("2026-05-22"))).toBeNull();
  });
});

describe("month filters", () => {
  it("covers every day of the month picked, and nothing for a bad one", () => {
    expect(monthRange("2026-12")).toEqual({ gte: parseInputDate("2026-12-01"), lt: parseInputDate("2027-01-01") });
    expect([monthRange(""), monthRange("2026-13"), monthRange(null)]).toEqual([null, null, null]);
  });

  it("lists the months from the first record to now, newest first", () => {
    expect(monthsSince(parseInputDate("2025-11-20"), parseInputDate("2026-02-03")!).map((m) => m.key)).toEqual(["2026-02", "2026-01", "2025-12", "2025-11"]);
    expect(monthsSince(null, parseInputDate("2026-02-03")!)).toEqual([{ key: "2026-02", label: "Feb 2026" }]);
  });
});

describe("CAS numbers", () => {
  it("tidies a list of CAS numbers and finds the wrong one", () => {
    expect(normalizeCasList("121 - 33 - 5 / CAS No. 25265-71-8")).toBe("121-33-5, 25265-71-8");
    expect(normalizeCasList("121-33-5\n25265718;121-33-5")).toBe("121-33-5, 25265-71-8");
    expect(normalizeCasList("121-33-5، 25265-71-8")).toBe("121-33-5, 25265-71-8"); // Arabic comma
    expect(normalizeCasList(" , ")).toBe("");
    expect(splitList("121-33-5, 25265-71-8")).toEqual(["121-33-5", "25265-71-8"]);
    expect(splitList(null)).toEqual([]);
    expect(firstInvalid("121-33-5, 25265-71-9", isValidCas)).toBe("25265-71-9");
    expect(firstInvalid("121-33-5, 25265-71-8", isValidCas)).toBeNull();
  });

  it("checks the check digit", () => {
    expect(isValidCas("78-70-6")).toBe(true); // linalool
    expect(isValidCas("121-33-5")).toBe(true); // vanillin
    expect(isValidCas("78-70-5")).toBe(false);
    expect(isValidCas("hello")).toBe(false);
  });

  it("tidies CAS numbers pasted from websites, PDFs and sheets", () => {
    expect(normalizeCas(" 78-70-6 ")).toBe("78-70-6");
    expect(normalizeCas("78\u201170\u20116")).toBe("78-70-6"); // non-breaking hyphens
    expect(normalizeCas("121\u201333\u20135")).toBe("121-33-5"); // en dashes
    expect(normalizeCas("\u200E78 - 70 - 6\u200F")).toBe("78-70-6"); // direction marks from Arabic text
    expect(normalizeCas("CAS No.: 78-70-6")).toBe("78-70-6");
    expect(normalizeCas("CAS# 121-33-5")).toBe("121-33-5");
    expect(normalizeCas("CAS-No. 78-70-6")).toBe("78-70-6");
    expect(normalizeCas("٧٨-٧٠-٦")).toBe("78-70-6"); // Arabic digits
    expect(normalizeCas("７８－７０－６")).toBe("78-70-6"); // full-width
    expect(normalizeCas("78706")).toBe("78-70-6");
    expect(normalizeCas("7732185")).toBe("7732-18-5");
    expect(normalizeCas("hello")).toBe("hello");
    expect(isValidCas(normalizeCas("CAS: 7732\u201318\u20135"))).toBe(true);
  });
});

describe("HS codes", () => {
  it("takes 4 to 12 digits, with or without dots", () => {
    expect(["2905.22", "2905.22.00", "2905220000", " 3302 10 "].map(isValidHsCode)).toEqual([true, true, true, true]);
    expect(["290", "2905.22.0000.000", "29O5.22", ".2905", "hello"].map(isValidHsCode)).toEqual([false, false, false, false, false]);
  });
});
