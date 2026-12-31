import { UserError } from "@/lib/services/errors";

/**
 * A product's other names, kept one per line. Typed or imported, they can also be separated by
 * semicolons. Not by "/" or commas: chemical names use both, like "2,4-Dimethyl".
 */
export function splitNames(text: string | null | undefined): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const raw of (text ?? "").split(/[\n;]/)) {
    const name = raw.replace(/\s+/g, " ").trim();
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      names.push(name);
    }
  }
  return names;
}

/** The other names as saved: one per line, without the main name, or null when there are none. */
export function joinNames(text: string | null | undefined, mainName?: string): string | null {
  const main = mainName?.replace(/\s+/g, " ").trim().toLowerCase();
  const names = splitNames(text).filter((n) => n.toLowerCase() !== main);
  return names.length ? names.join("\n") : null;
}

/** Product codes are VIO- and a number: VIO-001, VIO-220. */
export const CODE_PREFIX = "VIO-";

/** The code after the highest code with this prefix (VIO- unless the template says otherwise) in use, padded to at least three digits: VIO-565 after VIO-564. */
export function nextCode(codes: string[], prefix: string = CODE_PREFIX): string {
  const pattern = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\d+)$`, "i");
  const top = codes.reduce((max, c) => Math.max(max, Number(pattern.exec(c.trim())?.[1] ?? 0)), 0);
  return `${prefix}${String(top + 1).padStart(3, "0")}`;
}

/**
 * The name customers see: on quotes, invoices, delivery notes, credit notes and the e-invoice.
 * A product without a public name shows its internal name, so nothing is ever printed blank.
 */
export function publicName(item: { name: string; publicName?: string | null }): string {
  return item.publicName?.replace(/\s+/g, " ").trim() || item.name;
}

const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

/** A public name as saved: spaces tidied, null when empty. Public names are English only. */
export function cleanPublicName(text: string | null | undefined): string | null {
  const name = (text ?? "").replace(/\s+/g, " ").trim();
  if (!name) return null;
  if (ARABIC.test(name)) throw new UserError("The public name is English only. Take out the Arabic letters.");
  return name;
}
