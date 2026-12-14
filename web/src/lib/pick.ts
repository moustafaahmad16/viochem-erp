import type { PickOption } from "@/components/search-select";

type Product = { id: number; code: string; name: string; otherNames?: string | null; casNumber?: string | null; cas?: string | null; hsCode?: string | null };

/**
 * A product as a choice in a search window: name and code, its CAS number(s) underneath, and found
 * by any of them, or by any of its other names. `extra` adds to the second line, like what is in stock.
 */
export function productOption(i: Product, extra?: string): PickOption {
  const cas = i.casNumber ?? i.cas ?? "";
  return {
    value: i.id,
    label: `${i.name} (${i.code})`,
    detail: [cas ? `CAS ${cas}` : "", extra ?? ""].filter(Boolean).join(" · ") || undefined,
    keywords: [i.code, cas, i.hsCode ?? "", i.otherNames ?? ""].join(" "),
  };
}
