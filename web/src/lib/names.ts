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

/** The code after the highest VIO- code in use, padded to at least three digits: VIO-565 after VIO-564. */
export function nextCode(codes: string[]): string {
  const pattern = new RegExp(`^${CODE_PREFIX}(\\d+)$`, "i");
  const top = codes.reduce((max, c) => Math.max(max, Number(pattern.exec(c.trim())?.[1] ?? 0)), 0);
  return `${CODE_PREFIX}${String(top + 1).padStart(3, "0")}`;
}
