"use client";

import { useEffect } from "react";
import { sortCells, type SortOrder } from "@/lib/sorting";

/**
 * Click a list table's column title to sort its rows by that column; click again to turn the
 * order round, and a third time to go back to the order the list came in. Works on every list
 * table (table[data-cards]) on its own rows. A title that is already a link (a list split into
 * pages, which sorts on the server: see SortTh) is left to its link. The totals row stays at the
 * bottom, since it is in the table's foot.
 *
 * A cell can say what it sorts by with data-sort-value, when its text doesn't.
 *
 * Left alone: a table whose rows are being filled in (inputs), and one whose rows are not one row
 * per line (a row that spans several, or a heading row across the table).
 */
export function TableSort() {
  useEffect(() => {
    const state = new WeakMap<HTMLTableElement, { col: number; order: SortOrder; original: HTMLTableRowElement[] }>();
    let busy = false;

    const headRow = (table: HTMLTableElement) => table.tHead?.rows[table.tHead.rows.length - 1];
    const columns = (table: HTMLTableElement) => {
      const head = headRow(table);
      return head ? [...head.cells].reduce((n, th) => n + th.colSpan, 0) : 0;
    };
    const sortable = (table: HTMLTableElement) => {
      if (table.tBodies.length !== 1 || table.tBodies[0].querySelector("input:not([type=checkbox], [type=hidden], [type=submit]), select, textarea")) return false;
      const n = columns(table);
      return [...table.tBodies[0].rows].every((row) => [...row.cells].every((c) => c.rowSpan === 1) && [...row.cells].reduce((s, c) => s + c.colSpan, 0) === n);
    };
    /** The column a title is over, counting spans. */
    const columnOf = (th: HTMLTableCellElement) => {
      let col = 0;
      for (const cell of (th.parentElement as HTMLTableRowElement).cells) {
        if (cell === th) return col;
        col += cell.colSpan;
      }
      return -1;
    };
    const cellAt = (row: HTMLTableRowElement, col: number) => {
      let at = 0;
      for (const cell of row.cells) {
        if (at === col) return cell;
        at += cell.colSpan;
      }
      return null;
    };
    /** What a cell sorts by: its text, leaving out badges ("Low") beside a value, unless a badge is all there is. */
    const cellText = (cell: HTMLTableCellElement | null) => {
      if (!cell) return "";
      if (cell.dataset.sortValue !== undefined) return cell.dataset.sortValue;
      if (!cell.querySelector("[data-badge]")) return cell.textContent ?? "";
      const copy = cell.cloneNode(true) as HTMLElement;
      copy.querySelectorAll("[data-badge]").forEach((b) => b.remove());
      return copy.textContent?.trim() ? copy.textContent : (cell.textContent ?? "");
    };
    const canSortBy = (th: HTMLTableCellElement) => th.colSpan === 1 && !!th.textContent?.trim() && !th.querySelector("a, button, input, select");

    const apply = (table: HTMLTableElement) => {
      const s = state.get(table);
      const body = table.tBodies[0];
      if (!s || !body) return;
      const rows = [...body.rows];
      // Rows the page added since (a refresh): the order they came in is the new one.
      if (rows.length !== s.original.length || rows.some((r) => !s.original.includes(r))) s.original = s.original.filter((r) => rows.includes(r)).concat(rows.filter((r) => !s.original.includes(r)));
      const order = s.col < 0 ? s.original : sortCells(s.original.map((r) => cellText(cellAt(r, s.col))), s.order).map((i) => s.original[i]);
      if (order.every((r, i) => rows[i] === r)) return;
      busy = true;
      for (const r of order) body.appendChild(r);
      busy = false;
    };

    const mark = () => {
      for (const table of document.querySelectorAll<HTMLTableElement>("table[data-cards]")) {
        const head = headRow(table);
        if (!head) continue;
        // A list split into pages sorts on the server, by its titles' links, and only by those.
        if (head.querySelector("th[data-server-sort]")) continue;
        const ok = sortable(table);
        const s = state.get(table);
        for (const th of head.cells) {
          const on = ok && canSortBy(th);
          if (on !== th.hasAttribute("data-sortable")) {
            th.toggleAttribute("data-sortable", on);
            if (on) th.tabIndex = 0;
            else th.removeAttribute("tabindex");
          }
          if (!th.querySelector("a")) {
            const sorted = on && s && s.col === columnOf(th) ? (s.order === "asc" ? "ascending" : "descending") : null;
            if (sorted !== th.getAttribute("aria-sort")) {
              if (sorted) th.setAttribute("aria-sort", sorted);
              else th.removeAttribute("aria-sort");
            }
          }
        }
        if (ok && s) apply(table);
      }
    };

    const click = (e: MouseEvent) => {
      const th = (e.target as Element).closest?.("th[data-sortable]:not([data-server-sort])") as HTMLTableCellElement | null;
      const table = th?.closest("table[data-cards]") as HTMLTableElement | null;
      if (!th || !table || !table.tBodies[0]) return;
      const col = columnOf(th);
      const s = state.get(table) ?? { col: -1, order: "asc" as SortOrder, original: [...table.tBodies[0].rows] };
      // Numbers and dates start biggest and newest first; words start A to Z.
      const first: SortOrder = th.classList.contains("num") || th.classList.contains("text-end") ? "desc" : "asc";
      if (s.col !== col) Object.assign(s, { col, order: first });
      else if (s.order === first) s.order = first === "asc" ? "desc" : "asc";
      else s.col = -1;
      state.set(table, s);
      mark();
    };
    const key = (e: KeyboardEvent) => {
      if ((e.key === "Enter" || e.key === " ") && (e.target as Element).matches?.("th[data-sortable]:not([data-server-sort])")) {
        e.preventDefault();
        click(e as unknown as MouseEvent);
      }
    };

    mark();
    const watcher = new MutationObserver(() => {
      if (!busy) mark();
    });
    watcher.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("click", click);
    document.addEventListener("keydown", key);
    return () => {
      watcher.disconnect();
      document.removeEventListener("click", click);
      document.removeEventListener("keydown", key);
    };
  }, []);
  return null;
}
