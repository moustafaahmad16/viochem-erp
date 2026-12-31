"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { useAccess, useViewOnly } from "@/components/access";
import { AddDialog } from "@/components/add-dialog";
import type { FormState } from "@/components/forms";
import { SearchSelect } from "@/components/search-select";
import { canEditPath } from "@/lib/permissions";
import { productOption } from "@/lib/pick";
import { useT } from "@/i18n/client";
import { RemoveIconButton } from "@/components/line-buttons";
import { compareNames } from "@/lib/sort";

export type PickItem = { id: number; code: string; name: string; publicName?: string | null; otherNames?: string | null; cas: string | null; unit: string };
type Row = { key: number; itemId: string; qty: string };

const NEW = "__new__";

/** Adding a product that isn't in the list yet, without leaving the request: the Products form in a window. */
export type NewProduct = { action: (state: FormState, fd: FormData) => Promise<FormState>; fields: ReactNode };

/** Products A to Z; lines with no product picked yet stay at the bottom, in the order they were added. */
function sorted(rows: Row[], byId: Map<string, PickItem>): Row[] {
  const name = (r: Row) => byId.get(r.itemId)?.name;
  const picked = rows.filter((r) => name(r)).sort((a, b) => compareNames(name(a)!, name(b)!));
  return [...picked, ...rows.filter((r) => !name(r))];
}

/**
 * The products to ask about: pick each one, see its CAS number, type the quantity. Kept A to Z as products are picked.
 * With `newProduct`, a product not in the list yet can be added from here: it is saved to Products and chosen on its line.
 */
export function ProductRows({ items, initial, newProduct }: { items: PickItem[]; initial: { itemId: number; qty: string }[]; newProduct?: NewProduct }) {
  const t = useT();
  const access = useAccess();
  const viewOnly = useViewOnly();
  // Only for someone whose role may add products, on a page they may change.
  const canAdd = !!newProduct && !viewOnly && canEditPath(access, "/products");
  // Products added here; the page reloads its own list after the save, and then has them too.
  const [added, setAdded] = useState<PickItem[]>([]);
  const all = useMemo(() => {
    const known = new Set(items.map((i) => i.id));
    return [...items, ...added.filter((i) => !known.has(i.id))];
  }, [items, added]);
  const byId = useMemo(() => new Map(all.map((i) => [String(i.id), i])), [all]);
  // Which line asked for a new product (null: the button under the list), and the name searched for.
  const [adding, setAdding] = useState<{ key: number | null; typed: string } | null>(null);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!note) return;
    const hide = setTimeout(() => setNote(""), 4000);
    return () => clearTimeout(hide);
  }, [note]);
  const [rows, setRows] = useState<Row[]>(() => {
    const start = initial.map((r, i) => ({ key: i, itemId: String(r.itemId), qty: r.qty }));
    return start.length ? sorted(start, byId) : [{ key: 0, itemId: "", qty: "" }];
  });
  const [next, setNext] = useState(rows.length);
  const options = useMemo(() => {
    const list = all.map((i) => productOption(i));
    return canAdd ? [{ value: NEW, label: `+ ${t("New product…")}`, always: true }, ...list] : list;
  }, [all, canAdd, t]);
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
  const pick = (key: number, itemId: string, map = byId) => {
    setRows((rs) => sorted(rs.map((r) => (r.key === key ? { ...r, itemId } : r)), map));
    if (itemId) moved.current = key;
  };
  const created = (c: NonNullable<NonNullable<FormState>["created"]>) => {
    const d = c.details ?? {};
    const item: PickItem = { id: c.id, code: d.code ?? "", name: d.name ?? c.label, publicName: d.publicName, otherNames: d.otherNames, cas: d.cas ?? null, unit: d.unit ?? "kg" };
    setAdded((a) => [...a, item]);
    const map = new Map(byId).set(String(item.id), item);
    // On the line it was asked from; from the button, on an empty line, or a new one.
    const key = adding?.key ?? rows.find((r) => !r.itemId)?.key ?? null;
    if (key === null) {
      setRows((rs) => sorted([...rs, { key: next, itemId: String(item.id), qty: "" }], map));
      moved.current = next;
      setNext(next + 1);
    } else pick(key, String(item.id), map);
    setNote(t("{name} added to Products and chosen.", { name: item.name }));
    setAdding(null);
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
                    onChange={(v, typed) => (v === NEW ? setAdding({ key: r.key, typed }) : pick(r.key, v))}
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
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3">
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
        {canAdd && (
          <button type="button" onClick={() => setAdding({ key: null, typed: "" })} className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">
            <Plus className="size-4" strokeWidth={2} aria-hidden />
            {t("New product")}
          </button>
        )}
        {note && (
          <p role="status" className="text-xs text-emerald-700">
            ✓ {note}
          </p>
        )}
      </div>
      {adding && newProduct && (
        <AddDialog title={t("New product")} action={newProduct.action} fields={newProduct.fields} onCreated={created} onClose={() => setAdding(null)} prefill={{ name: adding.typed }} />
      )}
    </div>
  );
}
