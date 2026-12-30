import { describe, expect, it } from "vitest";
import Decimal from "decimal.js";
import { cellValue, compareValues, sortByParam, sortCells, sortParam, sortRows } from "@/lib/sorting";

describe("sortParam", () => {
  it("reads a known column and its order", () => {
    expect(sortParam({ by: "date", order: "desc" }, ["date", "total"] as const)).toEqual({ by: "date", order: "desc" });
    expect(sortParam({ by: "date" }, ["date"] as const)).toEqual({ by: "date", order: "asc" });
  });
  it("ignores a column the list doesn't have", () => {
    expect(sortParam({ by: "revenue" }, ["date"] as const)).toBeNull();
    expect(sortParam({}, ["date"] as const)).toBeNull();
  });
});

describe("sortRows", () => {
  it("sorts numbers, decimals, dates and text, with nothing last either way", () => {
    expect(sortRows([3, null, 10, 2], (x) => x, "asc")).toEqual([2, 3, 10, null]);
    expect(sortRows([3, null, 10, 2], (x) => x, "desc")).toEqual([10, 3, 2, null]);
    expect(sortRows(["10", "2", "1.5"].map((v) => new Decimal(v)), (x) => x, "asc").map(String)).toEqual(["1.5", "2", "10"]);
    const d = (s: string) => new Date(s);
    expect(sortRows([d("2026-03-01"), d("2025-12-31")], (x) => x, "asc").map((x) => x.getUTCFullYear())).toEqual([2025, 2026]);
    expect(sortRows(["INV-2026-0010", "inv-2026-0002", "Beta", "alpha"], (x) => x, "asc")).toEqual(["alpha", "Beta", "inv-2026-0002", "INV-2026-0010"]);
  });
  it("keeps ties in the order they came", () => {
    const rows = [{ k: 1, n: "a" }, { k: 0, n: "b" }, { k: 1, n: "c" }];
    expect(sortRows(rows, (r) => r.k, "desc").map((r) => r.n)).toEqual(["a", "c", "b"]);
  });
  it("leaves the list alone with no sort asked for", () => {
    const rows = [2, 1];
    expect(sortByParam(rows, null, { x: (r: number) => r })).toBe(rows);
  });
  it("compares nothing with nothing as equal", () => {
    expect(compareValues(null, "")).toBe(0);
  });
});

describe("cellValue", () => {
  it("reads dates in English and Arabic", () => {
    expect(cellValue("08 Oct 2026")).toEqual({ kind: "date", value: Date.UTC(2026, 9, 8) });
    expect(cellValue("08 أكتوبر 2026")).toEqual({ kind: "date", value: Date.UTC(2026, 9, 8) });
  });
  it("reads amounts, quantities with units and percentages", () => {
    expect(cellValue("1,234.50")).toEqual({ kind: "number", value: 1234.5 });
    expect(cellValue("12 kg")).toEqual({ kind: "number", value: 12 });
    expect(cellValue("-3.5%")).toEqual({ kind: "number", value: -3.5 });
    expect(cellValue("EGP 5,000.00")).toEqual({ kind: "number", value: 5000 });
    expect(cellValue("٤٥٧")).toEqual({ kind: "number", value: 457 });
  });
  it("treats a dash or nothing as empty, and anything else as text", () => {
    expect(cellValue("—")).toBeNull();
    expect(cellValue("  ")).toBeNull();
    expect(cellValue("QUO-2026-0001")).toEqual({ kind: "text", value: "QUO-2026-0001" });
  });
});

describe("sortCells", () => {
  it("sorts a column of amounts as numbers, empty cells last", () => {
    expect(sortCells(["1,000.00", "—", "250.00", "9.00"], "desc")).toEqual([0, 2, 3, 1]);
  });
  it("sorts a column of dates by date", () => {
    expect(sortCells(["01 Feb 2026", "15 Jan 2026", "03 Dec 2025"], "asc")).toEqual([2, 1, 0]);
  });
  it("sorts a mixed column as text", () => {
    expect(sortCells(["Beta", "12", "alpha"], "asc")).toEqual([1, 2, 0]);
    expect(sortCells(["Zeta Labs", "3M Egypt", "Acme"], "asc")).toEqual([1, 2, 0]);
  });
});
