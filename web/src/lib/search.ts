/**
 * Matching typed text against names, codes and CAS numbers, the same way in English and Arabic.
 *
 * Arabic is written with or without hamza on the alef, with ى or ي at the end, ة or ه, and
 * sometimes with vowel marks; numbers come in Arabic-Indic digits from Arabic keyboards. All of
 * those are folded to one form, so "احمد" finds "أحمد" and "٧٨-٧٠-٦" finds 78-70-6.
 */
export function fold(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // Latin accents: "é" → "e"
    .replace(/[ً-ٰٟـ]/g, "") // Arabic vowel marks and the stretching tatweel
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\s+/g, " ")
    .trim();
}

/** Only letters and digits, so "78706" finds CAS 78-70-6 and "lin001" finds LIN-001. */
const compact = (folded: string) => folded.replace(/[^\p{L}\p{N}]/gu, "");

export type Searchable = { label: string; keywords?: string; group?: string };

export type Prepared = { text: string; compact: string; label: string };

/** What a search looks through for one option: its label, extra words (codes, CAS numbers) and group. */
export function prepare(o: Searchable): Prepared {
  const text = fold([o.label, o.keywords, o.group].filter(Boolean).join(" "));
  return { text, compact: compact(text), label: fold(o.label) };
}

/**
 * How well an option fits what was typed: null when it doesn't, otherwise lower is better.
 * Every word typed has to be found somewhere. Options whose name starts with the text come first,
 * then those with a word starting with it, then the rest.
 */
export function score(p: Prepared, query: string): number | null {
  const q = fold(query);
  if (!q) return 0;
  for (const word of q.split(" ")) {
    if (p.text.includes(word)) continue;
    const c = compact(word);
    if (c && p.compact.includes(c)) continue;
    return null;
  }
  if (p.label.startsWith(q)) return 0;
  if (p.label.includes(` ${q}`) || p.label.includes(`(${q}`)) return 1;
  if (p.label.includes(q)) return 2;
  return 3;
}

/** The options that match, best first; options that fit equally well keep their order. */
export function search<T extends Searchable>(options: T[], query: string, prepared: Prepared[] = options.map(prepare)): T[] {
  if (!fold(query)) return options;
  return options
    .map((o, i) => ({ o, i, s: score(prepared[i], query) }))
    .filter((x): x is { o: T; i: number; s: number } => x.s !== null)
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .map((x) => x.o);
}
