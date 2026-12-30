"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";

/**
 * A column title on a list split into pages: a link that sorts the whole list by this column
 * (?by=…&order=…), back to its first page. Click again to turn the order round, and a third time
 * to go back to the list's own order. Numbers and dates (num, or newest) start biggest first.
 */
export function SortTh({ by, children, num = false, newest = false, className }: { by: string; children: ReactNode; num?: boolean; newest?: boolean; className?: string }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const on = params.get("by") === by;
  const order = params.get("order") === "desc" ? "desc" : "asc";
  const first = num || newest ? "desc" : "asc";
  const next = new URLSearchParams(params);
  next.delete("page");
  if (!on) {
    next.set("by", by);
    next.set("order", first);
  } else if (order === first) {
    next.set("order", first === "asc" ? "desc" : "asc");
  } else {
    next.delete("by");
    next.delete("order");
  }
  const q = next.toString();
  return (
    <th data-sortable="" data-server-sort="" aria-sort={on ? (order === "asc" ? "ascending" : "descending") : undefined} className={[num ? "num" : "", className ?? ""].join(" ").trim() || undefined}>
      <Link href={q ? `${pathname}?${q}` : pathname} scroll={false} className="hover:text-slate-900">
        {children}
      </Link>
    </th>
  );
}
