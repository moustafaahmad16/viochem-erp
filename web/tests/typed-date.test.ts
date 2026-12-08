import { describe, expect, it } from "vitest";
import { parseTypedDate } from "@/lib/typed-date";

const today = new Date(Date.UTC(2026, 11, 8));
const p = (s: string) => parseTypedDate(s, today);

describe("typed dates", () => {
  it("reads day first, as written in Egypt", () => {
    expect(p("7/12/2026")).toBe("2026-12-07");
    expect(p("07-12-26")).toBe("2026-12-07");
    expect(p("7.12.2026")).toBe("2026-12-07");
    expect(p("7/12")).toBe("2026-12-07");
    expect(p("13/1")).toBe("2026-01-13");
  });

  it("reads month names in English and Arabic", () => {
    expect(p("7 dec")).toBe("2026-12-07");
    expect(p("07 Dec 2026")).toBe("2026-12-07");
    expect(p("7 December 2027")).toBe("2027-12-07");
    expect(p("Dec 7 2026")).toBe("2026-12-07");
    expect(p("٧ ديسمبر ٢٠٢٦")).toBe("2026-12-07");
    expect(p("08 أكتوبر 2026")).toBe("2026-10-08");
    expect(p("1 ابريل")).toBe("2026-04-01");
  });

  it("takes the stored form too", () => {
    expect(p("2026-12-07")).toBe("2026-12-07");
  });

  it("refuses what isn't a real day", () => {
    expect(p("31/2/2026")).toBeNull();
    expect(p("12/13/2026")).toBeNull();
    expect(p("hello")).toBeNull();
    expect(p("7 dec hello")).toBeNull();
    expect(p("")).toBeNull();
  });
});
