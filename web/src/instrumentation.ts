import type { Instrumentation } from "next";

// Runs once when the server starts. Errors start going to the admin page, the start (or update to a
// new version) is noted there, and on the Windows app the database file is brought up to date and the
// daily backups start.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { captureConsoleErrors, recordStart } = await import("@/lib/services/system-log");
  const { appVersion, isDesktop } = await import("@/lib/desktop/config");
  captureConsoleErrors();
  if (process.env.VIOCHEM_DATA_DIR) {
    const { startDesktop } = await import("@/lib/desktop/start");
    await startDesktop();
  }
  // After the database is up to date, so the history tables exist.
  await recordStart(appVersion(), { everyStart: isDesktop() });
}

/** Errors on any page, form or download, kept for the admin page with the address they happened on. */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { recordRequestError } = await import("@/lib/services/system-log");
  await recordRequestError(err, request.path, context.routeType);
};
