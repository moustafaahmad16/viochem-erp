import { fold, prepare, score } from "./search";

/** Rows on one page of a list. */
export const PAGE_SIZE = 50;

type Params = Record<string, string | string[] | undefined>;

/** The page asked for in the address (?page=3), counted from 1. Anything odd means page 1. */
export function pageParam(params: Params): number {
  const n = Number(params.page);
  return Number.isInteger(n) && n > 1 ? n : 1;
}

/** What was typed in a list's search box (?q=…), trimmed. */
export function queryParam(params: Params): string {
  return String(params.q ?? "").trim();
}

/** Prisma's skip and take for a page. */
export function pageWindow(page: number, size = PAGE_SIZE) {
  return { skip: (page - 1) * size, take: size };
}

/** One page of rows that are already in memory. */
export function slicePage<T>(rows: T[], page: number, size = PAGE_SIZE): T[] {
  return rows.slice((page - 1) * size, page * size);
}

/** Whether a name fits what was typed, the same way as every other search (Arabic spellings, any case). */
export function nameMatches(name: string, query: string): boolean {
  return score(prepare({ label: name }), query) !== null;
}

/** The ids of the records whose name fits what was typed. */
export function idsMatching(rows: { id: number; name: string }[], query: string): number[] {
  const prepared = rows.map((r) => ({ id: r.id, p: prepare({ label: r.name }) }));
  return prepared.filter((r) => score(r.p, query) !== null).map((r) => r.id);
}

/**
 * Forms of a typed document number to look for: as typed, in capitals (QUO-2026-0001), and with
 * Arabic-Indic digits turned into 0-9, so "quo-2026-1", "٤٥٧" and "457" all find what they mean.
 */
export function numberForms(query: string): string[] {
  const plain = fold(query).replace(/\s+/g, "");
  return [...new Set([query.trim(), plain, plain.toUpperCase()].filter(Boolean))];
}
