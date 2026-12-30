import { MONTHS } from "@/i18n/core";

/**
 * Sorting a list by one of its columns. A list that is split into pages sorts on the server, by
 * ?by=…&order=asc|desc in the address, so the order covers the whole list and not only the page
 * on screen. Every other list sorts in the browser (see TableSort), reading the cells' text.
 */

export type SortOrder = "asc" | "desc";
/** What a row is sorted by. Nothing (null, undefined, "") always goes last, whichever way round. */
export type SortValue = string | number | boolean | Date | { toNumber(): number } | null | undefined;

type Params = Record<string, string | string[] | undefined>;

/** The column the address asks to sort by, if it is one this list knows. */
export function sortParam<K extends string>(params: Params, keys: readonly K[]): { by: K; order: SortOrder } | null {
  const by = String(params.by ?? "") as K;
  if (!keys.includes(by)) return null;
  return { by, order: params.order === "desc" ? "desc" : "asc" };
}

const collator = new Intl.Collator(["en", "ar"], { numeric: true, sensitivity: "base" });

function plain(v: SortValue): string | number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isNaN(v) ? null : v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "string") return v;
  if (v instanceof Date) return v.getTime();
  return v.toNumber();
}

/** Compares two values: numbers as numbers, text A to Z (with 2 before 10), nothing last. */
export function compareValues(a: SortValue, b: SortValue, order: SortOrder = "asc"): number {
  const x = plain(a);
  const y = plain(b);
  if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
  const c = typeof x === "number" && typeof y === "number" ? x - y : collator.compare(String(x), String(y));
  return order === "asc" ? c : -c;
}

/** A sorted copy. Rows that tie keep the order they came in. */
export function sortRows<T>(rows: T[], get: (row: T) => SortValue, order: SortOrder): T[] {
  return rows
    .map((row, i) => ({ row, i, v: get(row) }))
    .sort((a, b) => compareValues(a.v, b.v, order) || a.i - b.i)
    .map((r) => r.row);
}

/** Sorts by the column the address asks for, with the getter given for that column; else as it was. */
export function sortByParam<T, K extends string>(rows: T[], sort: { by: K; order: SortOrder } | null, columns: Record<K, (row: T) => SortValue>): T[] {
  return sort ? sortRows(rows, columns[sort.by], sort.order) : rows;
}

const ARABIC_DIGITS = /[٠-٩۰-۹]/g;
const MONTH_INDEX = new Map<string, number>([...MONTHS.en.map((m, i) => [m.toLowerCase(), i] as const), ...MONTHS.ar.map((m, i) => [m, i] as const)]);

/**
 * What a cell's text sorts as, for the lists sorted in the browser: a date ("08 Oct 2026",
 * "08 أكتوبر 2026"), a number ("1,234.50", "12 kg", "-3%"), or else the text itself. A dash or
 * nothing is null.
 */
export function cellValue(text: string): { kind: "date" | "number" | "text"; value: string | number } | null {
  const s = text
    .replace(ARABIC_DIGITS, (d) => String((d.charCodeAt(0) - (d >= "۰" ? 0x6f0 : 0x660))))
    .replace(/٬/g, ",")
    .replace(/٫/g, ".")
    .replace(/\s+/g, " ")
    .trim();
  if (!s || /^[—–-]+$/.test(s)) return null;
  const date = /^(\d{1,2}) (\S+) (\d{4})/.exec(s);
  if (date && MONTH_INDEX.has(date[2].toLowerCase())) {
    return { kind: "date", value: Date.UTC(Number(date[3]), MONTH_INDEX.get(date[2].toLowerCase())!, Number(date[1])) };
  }
  const num = /^(?:EGP |USD |EUR )?([-−]?)\(?(\d[\d,]*(?:\.\d+)?)\)?(?=$|[\s%A-Za-z\u0600-\u06FF])/.exec(s);
  if (num) {
    const n = Number(num[2].replace(/,/g, ""));
    if (!Number.isNaN(n)) return { kind: "number", value: num[1] ? -n : n };
  }
  return { kind: "text", value: s };
}

/**
 * Sorts a column's cells, read by cellValue. A column whose cells are all dates sorts by date,
 * all numbers by number; otherwise by the text. Returns the cells' positions in their new order.
 */
export function sortCells(texts: string[], order: SortOrder): number[] {
  const cells = texts.map((text, i) => ({ i, c: cellValue(text) }));
  const kinds = new Set(cells.flatMap((x) => (x.c ? [x.c.kind] : [])));
  const kind = kinds.size === 1 ? [...kinds][0] : "text";
  const value = (x: (typeof cells)[number]): SortValue => (x.c === null ? null : kind === "text" ? String(x.c.kind === "text" ? x.c.value : texts[x.i].trim()) : x.c.value);
  return cells.sort((a, b) => compareValues(value(a), value(b), order) || a.i - b.i).map((x) => x.i);
}
