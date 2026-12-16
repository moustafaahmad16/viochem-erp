"use client";

import { useEffect } from "react";

/**
 * Copies each list table's column titles onto its cells (data-label), so on a phone, where the
 * rows turn into cards, every value says what it is. Watches the page, so tables that appear
 * later (another page, a search, a filter) are labelled too.
 */
export function CardLabels() {
  useEffect(() => {
    const label = () => {
      for (const table of document.querySelectorAll<HTMLTableElement>("table[data-cards]")) {
        const titles: string[] = [];
        const head = table.tHead?.rows[table.tHead.rows.length - 1];
        for (const th of head?.cells ?? []) for (let i = 0; i < th.colSpan; i++) titles.push(th.textContent?.replace(/[↕▲▼]/g, "").trim() ?? ""); // without a sort arrow
        for (const body of [...table.tBodies, ...(table.tFoot ? [table.tFoot] : [])]) {
          for (const row of body.rows) {
            let col = 0;
            let first = true;
            for (const cell of row.cells) {
              const text = col === 0 && body === table.tFoot ? "" : (titles[col] ?? "");
              if (cell.dataset.label !== text) cell.dataset.label = text;
              // The first cell with something in it, other than a tick box, names the row.
              if (first && cell.textContent?.trim()) {
                cell.dataset.first = "";
                first = false;
              }
              col += cell.colSpan;
            }
          }
        }
      }
    };
    label();
    const watcher = new MutationObserver(label);
    watcher.observe(document.body, { childList: true, subtree: true });
    return () => watcher.disconnect();
  }, []);
  return null;
}
