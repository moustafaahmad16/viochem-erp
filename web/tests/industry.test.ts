import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { ALL_UNITS, DEFAULT_INDUSTRY, identifierHeading, industryTemplate, productSearchHint, productTag, TEMPLATES } from "@/lib/industry";
import { nextCode } from "@/lib/names";
import { productOption } from "@/lib/pick";
import { getIndustry, setIndustry } from "@/lib/services/industry";
import { translator } from "@/i18n/core";

describe("industry templates", () => {
  it("falls back to chemicals, VIOCHEM's trade, for a database that never picked one", () => {
    expect(DEFAULT_INDUSTRY).toBe("chemicals");
    expect(industryTemplate(undefined).id).toBe("chemicals");
    expect(industryTemplate("no-such-trade").id).toBe("chemicals");
    expect(industryTemplate("electrical").id).toBe("electrical");
  });

  it("keeps chemicals as it was: CAS number, hazard class, kg first, expiry dates, VIO- codes", () => {
    const tpl = industryTemplate("chemicals");
    expect(tpl.details).toEqual(["casNumber", "hazardClass"]);
    expect(tpl.units[0]).toBe("kg");
    expect(tpl.tracksExpiry).toBe(true);
    expect(nextCode(["VIO-001", "VIO-564"], tpl.codePrefix)).toBe("VIO-565");
    expect(productSearchHint(tpl)).toBe("Search by name, other name, code or CAS number");
    expect(identifierHeading(tpl)).toBe("CAS");
  });

  it("gives electrical supplies brand, model and ratings, pieces first, no expiry, EL- codes", () => {
    const tpl = industryTemplate("electrical");
    expect(tpl.details).toEqual(["brand", "modelNo", "specs"]);
    expect(tpl.units[0]).toBe("pcs");
    expect(tpl.tracksExpiry).toBe(false);
    expect(nextCode(["VIO-900", "EL-009"], tpl.codePrefix)).toBe("EL-010");
    expect(identifierHeading(tpl)).toBe("Brand and model");
  });

  it("has Arabic for every template's name, tagline and units", () => {
    const t = translator("ar");
    for (const tpl of TEMPLATES) {
      for (const text of [tpl.name, tpl.tagline, productSearchHint(tpl), ...tpl.units]) expect([text, t(text) !== text]).toEqual([text, true]);
    }
    expect(new Set(TEMPLATES.map((tpl) => tpl.id)).size).toBe(TEMPLATES.length);
    expect(ALL_UNITS).toEqual(expect.arrayContaining(["kg", "pcs", "m"]));
  });
});

describe("the line under a product's name", () => {
  it("shows CAS numbers for a chemical and brand and model for an electrical product", () => {
    expect(productTag({ casNumber: "78-70-6" })).toBe("CAS 78-70-6");
    expect(productTag({ brand: "Schneider Electric", modelNo: "A9F74216" })).toBe("Schneider Electric · Model A9F74216");
    expect(productTag({})).toBe("");
  });

  it("finds a product in a picker by its brand or model", () => {
    const o = productOption({ id: 1, code: "EL-001", name: "Breaker 16A", brand: "ABB", modelNo: "S201-C16" }, "40 pcs in stock");
    expect(o.detail).toBe("ABB · Model S201-C16 · 40 pcs in stock");
    expect(o.keywords).toContain("S201-C16");
    expect(o.keywords).toContain("ABB");
    expect(productOption({ id: 2, code: "VIO-001", name: "Linalool", casNumber: "78-70-6" }).detail).toBe("CAS 78-70-6");
  });
});

describe("choosing the business type", () => {
  afterAll(async () => {
    await setIndustry("chemicals");
  });

  it("is chemicals until changed, keeps the choice, and refuses a type not in the list", async () => {
    expect((await getIndustry()).id).toBe("chemicals");
    await setIndustry("electrical");
    expect((await db.etaSettings.findUnique({ where: { id: 1 } }))?.industry).toBe("electrical");
    expect((await getIndustry()).id).toBe("electrical");
    await expect(setIndustry("bakery")).rejects.toThrow("Choose a business type from the list.");
    expect((await getIndustry()).id).toBe("electrical");
  });
});
