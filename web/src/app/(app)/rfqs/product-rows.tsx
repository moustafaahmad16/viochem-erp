"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { SearchSelect } from "@/components/search-select";
import { productOption } from "@/lib/pick";
import { useT } from "@/i18n/client";
import { RemoveIconButton } from "@/components/line-buttons";
import { compareNames } from "@/lib/sort";

export type PickItem = { id: number; code: string; name: string; publicName?: string | null; otherNames?: string | null; cas: string | null; brand?: string | null; modelNo?: string | null; unit: string };
type Row = { key: number; itemId: string; qty: string };

/** Products A to Z; lines with no product picked yet stay at the bottom, in the order they were added. */
function sorted(rows: Row[], byId: Map<string, PickItem>): Row[] {
  const name = (r: Row) => byId.get(r.itemId)?.name;
  const picked = rows.filter((r) => name(r)).sort((a, b) => compareNames(name(a)!, name(b)!));
  return [...picked, ...rows.filter((r) => !name(r))];
}

/** The products to ask about: pick each one, see its CAS number, type the quantity. Kept A to Z as products are picked. */
export function ProductRows({ items, initial }: { items: PickItem[]; initial: { itemId: number; qty: string }[] }) {
  const t = useT();
  const byId = useMemo(() => new Map(items.map((i) => [String(i.id), i])), [items]);
  const [rows, setRows] = useState<Row[]>(() => {
    const start = initial.map((r, i) => ({ key: i, itemId: String(r.itemId), qty: r.qty }));
    return start.length ? sorted(start, byId) : [{ key: 0, itemId: "", qty: "" }];
  });
  const [next, setNext] = useState(rows.length);
  const options = useMemo(() => items.map((i) => productOption(i)), [items]);
  const set = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  // A product just picked moves to its place A to Z; its quantity box follows it, ready to type in.
  const qtyBoxes = useRef(new Map<number, HTMLInputElement>());
  const moved = useRef<number | null>(null);
  useEffect(() => {
    if (moved.current === null) return;
    const box = qtyBoxes.current.get(moved.current);
    moved.current = null;
    box?.scrollIntoView({ block: "nearest" });
    box?.focus();
  }, [rows]);
  const pick = (key: number, itemId: string) => {
    setRows((rs) => sorted(rs.map((r) => (r.key === key ? { ...r, itemId } : r)), byId));
    if (itemId) moved.current = key;
  };
  // A product picked on more than one line: the server refuses to save that, so show it here first.
  const firstLine = new Map<string, number>();
  rows.forEach((r, i) => r.itemId && !firstLine.has(r.itemId) && firstLine.set(r.itemId, i + 1));
  const repeats = new Map<string, number>();
  for (const r of rows) if (r.itemId) repeats.set(r.itemId, (repeats.get(r.itemId) ?? 0) + 1);
  const input = "block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20";

  return (
    <div>
      {/* Fixed columns: a long product name is cut short in its box instead of pushing the quantity and the remove button out of sight. */}
      <table data-cards className="w-full table-fixed text-sm">
        <colgroup>
          <col />
          <col className="w-32" />
          <col className="w-40" />
          <col className="w-12" />
        </colgroup>
        <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium uppercase tracking-wide text-slate-500 [&_th]:px-4 [&_th]:py-2.5 [&_th]:text-start [&_th]:font-medium">
          <tr>
            <th>{t("Product")}</th>
            <th>{t("CAS")}</th>
            <th>{t("Quantity")}</th>
            <th />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 [&_td]:px-4 [&_td]:py-2">
          {rows.map((r, i) => {
            const item = byId.get(r.itemId);
            const repeated = (repeats.get(r.itemId) ?? 0) > 1;
            const first = firstLine.get(r.itemId);
            return (
              <tr key={r.key} className={repeated ? "bg-amber-50" : undefined}>
                <td className="min-w-0">
                  <SearchSelect
                    name={`item_${i}`}
                    value={r.itemId}
                    onChange={(v) => pick(r.key, v)}
                    aria-label={t("Product")}
                    options={options}
                    placeholder={t("Choose…")}
                    className={repeated ? "ring-2 ring-amber-400" : ""}
                  />
                  {repeated && (
                    <p className="mt-1 text-xs font-medium text-amber-800">
                      {first === i + 1 ? t("This product is on more than one line.") : t("Already on line {n}. Put the total quantity on one line.", { n: first ?? 0 })}
                    </p>
                  )}
                </td>
                <td className="break-words font-mono text-xs text-slate-600">{item?.cas ?? ""}</td>
                <td>
                  <div className="flex items-center gap-2">
                    <input name={`qty_${i}`} ref={(el) => { if (el) qtyBoxes.current.set(r.key, el); else qtyBoxes.current.delete(r.key); }} value={r.qty} onChange={(e) => set(r.key, { qty: e.target.value })} inputMode="decimal" aria-label={t("Quantity")} className={`${input} w-24 text-end`} />
                    <span className="text-xs text-slate-500">{item ? t(item.unit) : ""}</span>
                  </div>
                </td>
                <td className="whitespace-nowrap text-end">
                  {rows.length > 1 && (
                    <RemoveIconButton type="button" label={t("Remove")} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="px-4 py-3">
        <button
          type="button"
          onClick={() => {
            setRows((rs) => [...rs, { key: next, itemId: "", qty: "" }]);
            setNext(next + 1);
          }}
          className="text-sm font-medium text-brand-700 hover:underline"
        >
          + {t("Add product")}
        </button>
      </div>
    </div>
  );
}
