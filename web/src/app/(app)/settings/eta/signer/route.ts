import { readFile } from "node:fs/promises";
import path from "node:path";
import { requireAdmin } from "@/lib/auth";
import { isDesktop, networkAddresses, networkName } from "@/lib/desktop/config";
import { SIGNER_SCHEME } from "@/lib/eta/local";

/**
 * The e-seal signer for the computer the USB token is plugged into, as one file to double-click.
 * A small batch header starts PowerShell on the script below it, which only accepts requests from
 * the address it was downloaded from. In the Windows app, also from the other addresses the office
 * network reaches VIOCHEM at, so it keeps working whichever one the accountant opens.
 */
export async function GET(request: Request) {
  await requireAdmin();
  const host = request.headers.get("x-forwarded-host") ?? new URL(request.url).host;
  const proto = request.headers.get("x-forwarded-proto") ?? new URL(request.url).protocol.replace(":", "");
  const origin = `${proto}://${host}`;
  const origins = [...new Set([origin, ...(isDesktop() ? [networkName(), ...networkAddresses()] : [])])];
  const script = (await readFile(path.join(process.cwd(), "signer", "viochem-signer.ps1"), "utf8")).replace(
    "'__VIOCHEM_ORIGIN__'",
    origins.map((o) => `'${o.replace(/'/g, "")}'`).join(", "),
  );
  // Each run also registers the viochem-signer: link for this Windows user, pointing at this file, so
  // the VIOCHEM page can start the signer by itself when it isn't running. The window stays open to
  // show an error; when it closes cleanly (already running), nothing is left behind.
  const launcher = [
    "@echo off",
    "title VIOCHEM e-seal signer",
    `reg add "HKCU\\Software\\Classes\\${SIGNER_SCHEME}" /ve /d "URL:VIOCHEM e-seal signer" /f >nul 2>&1`,
    `reg add "HKCU\\Software\\Classes\\${SIGNER_SCHEME}" /v "URL Protocol" /d "" /f >nul 2>&1`,
    `reg add "HKCU\\Software\\Classes\\${SIGNER_SCHEME}\\shell\\open\\command" /ve /d "\\"%~f0\\"" /f >nul 2>&1`,
    `powershell -NoProfile -ExecutionPolicy Bypass -Command "$s = Get-Content -LiteralPath '%~f0' -Raw; Invoke-Expression $s.Substring($s.IndexOf('#' + 'PS1'))"`,
    "if errorlevel 1 pause",
    "exit /b",
    "#PS1",
  ].join("\r\n");
  const body = `${launcher}\r\n${script.replace(/\r?\n/g, "\r\n")}`;
  return new Response(body, {
    headers: { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="viochem-signer.bat"', "Cache-Control": "no-store" },
  });
}
