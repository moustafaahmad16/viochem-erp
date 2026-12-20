/** Product names A to Z, ignoring case, with "Aldehyde C-9" before "Aldehyde C-10". */
export function compareNames(a: string, b: string): number {
  return a.localeCompare(b, "en", { sensitivity: "base", numeric: true });
}

export function byName<T>(list: T[], name: (x: T) => string): T[] {
  return [...list].sort((a, b) => compareNames(name(a), name(b)));
}
