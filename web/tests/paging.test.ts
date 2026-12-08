import { describe, expect, it } from "vitest";
import { idsMatching, nameMatches, numberForms, pageParam, pageWindow, slicePage } from "@/lib/paging";
import { pageNumbers } from "@/components/list-tools";

describe("paging lists", () => {
  it("reads the page from the address, and treats anything odd as page 1", () => {
    expect(pageParam({ page: "3" })).toBe(3);
    expect(pageParam({})).toBe(1);
    expect(pageParam({ page: "0" })).toBe(1);
    expect(pageParam({ page: "-2" })).toBe(1);
    expect(pageParam({ page: "2.5" })).toBe(1);
    expect(pageParam({ page: "abc" })).toBe(1);
  });

  it("takes 50 rows a page", () => {
    expect(pageWindow(1)).toEqual({ skip: 0, take: 50 });
    expect(pageWindow(3)).toEqual({ skip: 100, take: 50 });
    const rows = Array.from({ length: 120 }, (_, i) => i);
    expect(slicePage(rows, 3)).toEqual(rows.slice(100));
    expect(slicePage(rows, 4)).toEqual([]);
  });

  it("offers the first and last pages and two either side of this one", () => {
    expect(pageNumbers(1, 1)).toEqual([1]);
    expect(pageNumbers(1, 10)).toEqual([1, 2, 3, null, 10]);
    expect(pageNumbers(6, 10)).toEqual([1, null, 4, 5, 6, 7, 8, 9, 10]);
    expect(pageNumbers(10, 10)).toEqual([1, null, 8, 9, 10]);
    expect(pageNumbers(4, 10)).toEqual([1, 2, 3, 4, 5, 6, null, 10]);
  });
});

describe("searching lists", () => {
  it("finds names in any case and either Arabic spelling", () => {
    expect(nameMatches("Delta Cosmetics", "delta")).toBe(true);
    expect(nameMatches("Delta Cosmetics", "cosm del")).toBe(true);
    expect(nameMatches("أحمد للتجارة", "احمد")).toBe(true);
    expect(nameMatches("Delta Cosmetics", "nile")).toBe(false);
    const rows = [{ id: 1, name: "Delta Cosmetics" }, { id: 2, name: "Nile Detergents" }, { id: 3, name: "Delta Soap" }];
    expect(idsMatching(rows, "delta")).toEqual([1, 3]);
  });

  it("looks for a number as typed, in capitals and with Arabic digits as 0-9", () => {
    expect(numberForms("quo-2026-1")).toEqual(["quo-2026-1", "QUO-2026-1"]);
    expect(numberForms("٤٥٧")).toEqual(["٤٥٧", "457"]);
    expect(numberForms(" 457 ")).toEqual(["457"]);
  });
});
