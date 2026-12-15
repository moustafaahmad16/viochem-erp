"use client";

import { useEffect } from "react";
import { reportBrowserError } from "@/app/(app)/admin/actions";

// Noise from the browser itself or its add-ons, not from VIOCHEM.
const IGNORE = /ResizeObserver loop|extension:\/\/|Script error\.?$|NEXT_REDIRECT|AbortError/;

/** Sends errors that happen in this browser to the admin page's error list. A few per page at most. */
export function ErrorReporter() {
  useEffect(() => {
    let sent = 0;
    const send = (e: unknown) => {
      const message = e instanceof Error ? `${e.name === "Error" ? "" : `${e.name}: `}${e.message}` : String(e);
      const stack = e instanceof Error ? (e.stack ?? "") : "";
      if (sent >= 5 || IGNORE.test(message) || IGNORE.test(stack)) return;
      sent++;
      reportBrowserError(message, `${stack}\n${navigator.userAgent}`.trim(), location.pathname).catch(() => {});
    };
    const onError = (e: ErrorEvent) => send(e.error ?? e.message);
    const onRejection = (e: PromiseRejectionEvent) => send(e.reason);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
