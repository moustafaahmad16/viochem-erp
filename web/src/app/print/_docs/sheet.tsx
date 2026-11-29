import type { ReactNode } from "react";
import { PrintButton } from "../invoices/[id]/print-button";

/**
 * Around every printable page: grey on screen with Back and Print above, plain white on paper.
 * The page size (A4 portrait) is set once for all of them in the print layout.
 */
export function PrintPage({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-100 py-8 print:bg-white print:py-0">
      <div className="mx-auto mb-4 flex max-w-[210mm] justify-end print:hidden">
        <PrintButton />
      </div>
      {children}
    </div>
  );
}

/**
 * One document, the width of an A4 sheet. Several in a row (printing a selection) each start on
 * a new page.
 */
export function Sheet({ children }: { children: ReactNode }) {
  return (
    <article
      dir="ltr"
      className="mx-auto mb-8 max-w-[210mm] break-after-page bg-white p-12 text-[13px] text-slate-900 shadow last:mb-0 last:break-after-auto print:mb-0 print:p-0 print:shadow-none"
    >
      {children}
    </article>
  );
}
