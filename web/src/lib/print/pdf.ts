import "server-only";
import { createRequire } from "node:module";

/**
 * Turns printable pages into PDF files exactly as they print: each page is opened in a browser
 * engine signed in as the person asking, and saved as PDF on A4 portrait.
 *
 * - In the Windows app, the app itself does it (desktop/pdf.js), told where by VIOCHEM_PDF_URL.
 * - Elsewhere, a Chromium on the server through Playwright, when one is installed
 *   (PDF_CHROMIUM_PATH points at it if Playwright's own isn't there).
 * - With neither, null: the person can still print the selection and save it as PDF from the
 *   print window.
 */
export async function renderPdfs(origin: string, paths: string[], session: { name: string; value: string }): Promise<Buffer[] | null> {
  if (process.env.VIOCHEM_PDF_URL) return viaDesktop(paths, session);
  return viaPlaywright(origin, paths, session);
}

async function viaDesktop(paths: string[], session: { name: string; value: string }) {
  const res = await fetch(process.env.VIOCHEM_PDF_URL!, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.VIOCHEM_PDF_TOKEN ?? ""}` },
    body: JSON.stringify({ paths, cookie: session }),
  });
  if (!res.ok) throw new Error(`The app couldn't make the PDF (${res.status}).`);
  const { pdfs } = (await res.json()) as { pdfs: string[] };
  return pdfs.map((b) => Buffer.from(b, "base64"));
}

type Chromium = {
  launch(o: { executablePath?: string; args?: string[] }): Promise<{
    newContext(): Promise<{
      addCookies(c: { name: string; value: string; url: string }[]): Promise<void>;
      newPage(): Promise<{
        goto(url: string, o: { waitUntil: "networkidle" }): Promise<{ ok(): boolean; status(): number } | null>;
        evaluate(f: () => Promise<unknown>): Promise<unknown>;
        pdf(o: { preferCSSPageSize: boolean; printBackground: boolean; format: string }): Promise<Buffer>;
      }>;
    }>;
    close(): Promise<void>;
  }>;
};

/** Playwright, if this server has it. Loaded only when needed, and never bundled into the app. */
function playwright(): Chromium | null {
  const require = createRequire(`${process.cwd()}/`);
  for (const name of ["playwright-core", "playwright"]) {
    try {
      return (require(name) as { chromium: Chromium }).chromium;
    } catch {
      // Not installed here.
    }
  }
  return null;
}

async function viaPlaywright(origin: string, paths: string[], session: { name: string; value: string }) {
  const chromium = playwright();
  if (!chromium) return null;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.PDF_CHROMIUM_PATH || undefined, args: ["--no-sandbox"] });
  } catch {
    return null; // Playwright is here but no browser for it.
  }
  try {
    const context = await browser.newContext();
    await context.addCookies([{ ...session, url: origin }]);
    const page = await context.newPage();
    const out: Buffer[] = [];
    for (const path of paths) {
      const res = await page.goto(origin + path, { waitUntil: "networkidle" });
      if (!res?.ok()) throw new Error(`Couldn't open ${path} (${res?.status()}).`);
      await page.evaluate(() => document.fonts.ready);
      out.push(await page.pdf({ preferCSSPageSize: true, printBackground: true, format: "A4" }));
    }
    return out;
  } finally {
    await browser.close();
  }
}
