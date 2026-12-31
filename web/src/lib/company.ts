/**
 * The company a system belongs to: its short name, full trading name and logo. Every company runs
 * the same code on its own database, so these come from that database (EtaSettings), set when the
 * system was created. VIOCHEM's are the defaults, so its system looks as it always has.
 */

export const DEFAULT_COMPANY = { name: "VIOCHEM", tradingName: "Viochem For Trading and Industry" };

/** Largest logo kept, as a data URL. Online it travels to a new copy in an environment variable, which holds at most 64 KB. */
export const MAX_LOGO_CHARS = 60_000;

const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"];

/** A logo file as a data URL, or an error message when it isn't an image or is too big. */
export function logoDataUrl(type: string, bytes: Uint8Array): { url: string } | { error: string } {
  if (!LOGO_TYPES.includes(type)) return { error: "The logo should be a PNG, JPEG, WebP or SVG image." };
  const url = `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;
  if (url.length > MAX_LOGO_CHARS) return { error: "The logo is too big. Use one under 40 KB, such as a PNG about 400 pixels wide." };
  return { url };
}

/** A data URL taken apart, or null when it isn't one of the logo types. */
export function parseLogo(url: string | null | undefined): { type: string; bytes: Buffer } | null {
  const m = /^data:([\w/+.-]+);base64,([A-Za-z0-9+/=]+)$/.exec(url ?? "");
  if (!m || !LOGO_TYPES.includes(m[1])) return null;
  return { type: m[1], bytes: Buffer.from(m[2], "base64") };
}

const escapeXml = (s: string) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);

/** A plain logo for a company that has none yet: its name in large letters. */
export function nameLogo(name: string): string {
  const text = escapeXml(name.trim() || DEFAULT_COMPANY.name);
  const width = Math.max(160, Math.round(text.length * 26 + 40));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="80" viewBox="0 0 ${width} 80"><text x="50%" y="54" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="40" font-weight="700" fill="#1e3a8a">${text}</text></svg>`;
}
