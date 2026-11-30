import JSZip from "jszip";

/** A file name safe on Windows, phones and in a zip: no slashes or other reserved characters. */
export function safeFileName(name: string) {
  const clean = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").replace(/\s+/g, " ").trim().slice(0, 100);
  return clean || "document";
}

/** Names for files in one folder: a repeat gets " (2)", " (3)"… so no file replaces another. */
export function uniqueNames(names: string[], ext: string) {
  const seen = new Map<string, number>();
  return names.map((n) => {
    const base = safeFileName(n);
    const key = base.toLowerCase();
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    return `${base}${count > 1 ? ` (${count})` : ""}.${ext}`;
  });
}

export async function zipFiles(files: { name: string; data: Buffer }[]) {
  const zip = new JSZip();
  for (const f of files) zip.file(f.name, f.data);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
