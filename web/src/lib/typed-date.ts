import { fold } from "./search";

/**
 * Reading a date that someone typed, the way people in Egypt write them: day first. "7/12",
 * "7/12/2026", "07-12-26", "7 dec", "7 December 2026", "٧ ديسمبر ٢٠٢٦" and "2026-12-07" all mean
 * 07 Dec 2026. A day and month without a year are this year. Returns "YYYY-MM-DD", or null when
 * the text isn't a real date.
 */
const NAMES: [string, number][] = [
  ...["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"].flatMap((m, i): [string, number][] => [[m, i], [m.slice(0, 3), i]]),
  ["sept", 8],
  // Arabic names as written in Egypt, and the Levantine ones some people use.
  ...["يناير", "فبراير", "مارس", "ابريل", "مايو", "يونيو", "يوليو", "اغسطس", "سبتمبر", "اكتوبر", "نوفمبر", "ديسمبر"].map((m, i): [string, number] => [fold(m), i]),
  ...["كانون الثاني", "شباط", "اذار", "نيسان", "ايار", "حزيران", "تموز", "اب", "ايلول", "تشرين الاول", "تشرين الثاني", "كانون الاول"].map((m, i): [string, number] => [fold(m), i]),
  ["يونيه", 5],
  ["يوليه", 6],
];

const pad = (n: number) => String(n).padStart(2, "0");

/** The date as "YYYY-MM-DD" if day, month and year make a real calendar day. */
export function isoDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 1900 || year > 2200 || month < 0 || month > 11 || day < 1) return null;
  const d = new Date(Date.UTC(year, month, day));
  if (d.getUTCMonth() !== month) return null; // 31 Feb
  return `${year}-${pad(month + 1)}-${pad(day)}`;
}

const fullYear = (y: string) => (y.length <= 2 ? 2000 + Number(y) : Number(y));

export function parseTypedDate(text: string, today: Date): string | null {
  const s = fold(text).replace(/[,،]/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return null;
  const thisYear = today.getUTCFullYear();

  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) return isoDate(Number(m[1]), Number(m[2]) - 1, Number(m[3]));

  m = s.match(/^(\d{1,2})[-/. ](\d{1,2})(?:[-/. ](\d{2}|\d{4}))?$/);
  if (m) return isoDate(m[3] ? fullYear(m[3]) : thisYear, Number(m[2]) - 1, Number(m[1]));

  // A month written as a word, with the day before it ("7 dec 2026") or after it ("dec 7 2026").
  for (const [name, month] of [...NAMES].sort((a, b) => b[0].length - a[0].length)) {
    const i = s.indexOf(name);
    if (i < 0) continue;
    const before = s.slice(0, i).replace(/[-/.]/g, " ").trim();
    const after = s.slice(i + name.length).replace(/[-/.]/g, " ").trim();
    if (/\p{L}/u.test(before.replace(/^\d+/, "")) || /\p{L}/u.test(after)) continue;
    const nums = [...before.split(" "), ...after.split(" ")].filter(Boolean);
    if (!nums.every((n) => /^\d+$/.test(n))) continue;
    if (before && /^\d{1,2}$/.test(before)) return isoDate(after ? fullYear(after) : thisYear, month, Number(before));
    if (!before && nums.length >= 1 && nums.length <= 2) return isoDate(nums[1] ? fullYear(nums[1]) : thisYear, month, Number(nums[0]));
    return null;
  }
  return null;
}
