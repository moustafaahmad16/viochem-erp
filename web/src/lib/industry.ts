/**
 * Industry templates. Every company runs the same system on its own database, and the template
 * that fits its trade is chosen once, when that system is created: on the Windows app's first
 * start, or with INDUSTRY on the first deploy online (see prisma/seed.mjs). There is no screen to
 * change it later, so nobody inside the company can. The template decides which details
 * a product has, the units it is counted in, what shows under a product's name on lists and
 * printed documents, and the wording of the search boxes and the sign-in page.
 *
 * Adding a trade is adding one entry to TEMPLATES (and the Arabic for its texts in i18n/ar/industry.ts).
 * Nothing here changes what is stored: a product keeps every detail it has, shown or not.
 */

/** The product details a template can show, each a column on Item. */
export type ProductDetail = "casNumber" | "hazardClass" | "brand" | "modelNo" | "specs";

export type IndustryTemplate = {
  id: string;
  /** Its name in the Business type list. */
  name: string;
  /** One line under the logo on the sign-in page. */
  tagline: string;
  /** The product details shown on the product form, in this order. HS and EGS codes are always there. */
  details: ProductDetail[];
  /** The units a product can be counted in. The first is the default for a new product. */
  units: string[];
  /** Whether lots carry expiry dates worth watching (expiring lots on the dashboard and reports). */
  tracksExpiry: boolean;
  /** New product codes are this and a number: VIO-001, EL-001. */
  codePrefix: string;
  /** Examples in the product form, so they read like the trade's own products. */
  examples: { name: string; otherName: string };
};

export const TEMPLATES = [
  {
    id: "chemicals",
    name: "Chemicals",
    tagline: "Aroma chemicals · Imports · Sales",
    details: ["casNumber", "hazardClass"],
    units: ["kg", "L", "g", "pcs"],
    tracksExpiry: true,
    codePrefix: "VIO-",
    examples: { name: "Linalool", otherName: "Cedryl Methyl Ether" },
  },
  {
    id: "electrical",
    name: "Electrical supplies trading",
    tagline: "Electrical supplies · Imports · Sales",
    details: ["brand", "modelNo", "specs"],
    units: ["pcs", "m", "roll", "box", "set"],
    tracksExpiry: false,
    codePrefix: "EL-",
    examples: { name: "Circuit breaker 16A", otherName: "MCB 16A" },
  },
] as const satisfies readonly IndustryTemplate[];

export type IndustryId = (typeof TEMPLATES)[number]["id"];

/** VIOCHEM's trade, and the template of any database that never picked one. */
export const DEFAULT_INDUSTRY: IndustryId = "chemicals";

/** The template with this id, or the default one for an unknown or empty id. */
export function industryTemplate(id: string | null | undefined): IndustryTemplate {
  return TEMPLATES.find((tpl) => tpl.id === id) ?? TEMPLATES.find((tpl) => tpl.id === DEFAULT_INDUSTRY)!;
}

export function isIndustryId(id: string): id is IndustryId {
  return TEMPLATES.some((tpl) => tpl.id === id);
}

/** Every unit any template uses, so a product counted in one still shows after a switch. */
export const ALL_UNITS = [...new Set(TEMPLATES.flatMap((tpl) => tpl.units as readonly string[]))];

type Tagged = { casNumber?: string | null; cas?: string | null; brand?: string | null; modelNo?: string | null };

/**
 * The short line under a product's name on lists, pickers and printed documents: its brand and
 * model, or its CAS number(s). Built from what the product has, so it reads right in any template.
 */
export function productTag(i: Tagged): string {
  const cas = i.casNumber ?? i.cas ?? "";
  return [i.brand ?? "", i.modelNo ? `Model ${i.modelNo}` : "", cas ? `CAS ${cas}` : ""].filter(Boolean).join(" · ");
}

/** What the search boxes find a product by, in this template. */
export function productSearchHint(tpl: IndustryTemplate): string {
  if (tpl.details.includes("casNumber")) return "Search by name, other name, code or CAS number";
  if (tpl.details.includes("modelNo")) return "Search by name, other name, code, brand or model";
  return "Search by name, other name or code";
}

/** The heading of the products list's identifier column, or null when the template has none. */
export function identifierHeading(tpl: IndustryTemplate): string | null {
  if (tpl.details.includes("casNumber")) return "CAS";
  if (tpl.details.includes("modelNo")) return "Brand and model";
  return null;
}
