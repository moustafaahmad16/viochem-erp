import { describe, expect, it } from "vitest";
import { cleanPublicName, joinNames, nextCode, publicName, splitNames } from "@/lib/names";
import { productOption } from "@/lib/pick";

describe("other names", () => {
  it("split on lines and semicolons, never on commas or slashes", () => {
    expect(splitNames("2,4-Dimethyl  benzyl\nMCE;  mce ; ")).toEqual(["2,4-Dimethyl benzyl", "MCE"]);
    expect(splitNames("Heliotropine 25 %/Piperonal")).toEqual(["Heliotropine 25 %/Piperonal"]);
  });

  it("are saved one per line without the main name", () => {
    expect(joinNames("Linalool\nLinalol; Linalyl alcohol", "linalool")).toBe("Linalol\nLinalyl alcohol");
    expect(joinNames("  ", "Linalool")).toBeNull();
  });

  it("find a product in a search window", () => {
    expect(productOption({ id: 1, code: "VIO-120", name: "Cedar Amber", otherNames: "Cedryl Methyl Ether\nMCE" }).keywords).toContain("Cedryl Methyl Ether");
  });
});

describe("public names", () => {
  it("are what customers see, falling back to the internal name", () => {
    expect(publicName({ name: "Cedar Amber / Cedryl Methyl Ether / MCE", publicName: "Cedryl Methyl Ether" })).toBe("Cedryl Methyl Ether");
    expect(publicName({ name: "Linalool", publicName: "  " })).toBe("Linalool");
    expect(publicName({ name: "Linalool", publicName: null })).toBe("Linalool");
  });

  it("are saved tidy, English only", () => {
    expect(cleanPublicName("  Linalool   Synthetic ")).toBe("Linalool Synthetic");
    expect(cleanPublicName("")).toBeNull();
    expect(() => cleanPublicName("لينالول")).toThrow(/English only/);
  });

  it("find a product in a search window", () => {
    expect(productOption({ id: 1, code: "VIO-120", name: "CA MCE", publicName: "Cedar Amber" }).keywords).toContain("Cedar Amber");
  });
});

describe("product codes", () => {
  it("follow the highest VIO- number", () => {
    expect(nextCode(["VIO-001", "VIO-564", "vio-099", "LIN-900"])).toBe("VIO-565");
    expect(nextCode(["VIO-7"])).toBe("VIO-008");
    expect(nextCode([])).toBe("VIO-001");
  });
});
