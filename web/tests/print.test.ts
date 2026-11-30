import { describe, expect, it } from "vitest";
import { isPrintable, MAX_BULK, parseIds } from "@/app/print/_docs/registry";
import { safeFileName, uniqueNames } from "@/lib/print/zip";

describe("printing several documents", () => {
  it("reads the chosen ids, keeping their order and dropping junk and repeats", () => {
    expect(parseIds("3,1, 2,abc,-4,0,3,1.5")).toEqual([3, 1, 2]);
    expect(parseIds(undefined)).toEqual([]);
    expect(parseIds(Array.from({ length: 150 }, (_, i) => i + 1).join(","))).toHaveLength(MAX_BULK);
  });

  it("knows which kinds can be printed", () => {
    expect(isPrintable("invoices")).toBe(true);
    expect(isPrintable("toString")).toBe(false);
  });

  it("names the files in a zip safely, with no two the same", () => {
    expect(safeFileName('Statement A/B: "Co"')).toBe("Statement A-B- -Co-");
    expect(uniqueNames(["Invoice 12", "Statement Delta", "statement delta"], "pdf")).toEqual(["Invoice 12.pdf", "Statement Delta.pdf", "statement delta (2).pdf"]);
  });
});
