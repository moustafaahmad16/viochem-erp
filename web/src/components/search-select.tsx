"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search } from "lucide-react";
import { useT } from "@/i18n/client";
import { prepare, search } from "@/lib/search";

export type PickOption = {
  value: string | number;
  label: string;
  /** Options that name a group are listed under it, in the order the groups first appear. */
  group?: string;
  /** A smaller second line, like a product's CAS number or what is in stock. */
  detail?: string;
  /** More text the search looks through but doesn't show, like other CAS numbers or a code. */
  keywords?: string;
  /** Always listed, whatever is typed, like "+ Not found in our list…". */
  always?: boolean;
};

export type SearchSelectProps = {
  options: PickOption[];
  name?: string;
  id?: string;
  value?: string | number;
  defaultValue?: string | number;
  /** `typed` is what was in the search box, like a name to start a new record with when nothing matched. */
  onChange?: (value: string, typed: string) => void;
  /** An empty choice listed first, like "Oldest unpaid first". Without one, the first option is chosen to start. */
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  form?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  className?: string;
  /** A smaller box, for table rows and filters. */
  small?: boolean;
};

// More than this many rows makes the list slow on an old phone; typing narrows it anyway.
const SHOWN = 150;

const triggerClass =
  "flex w-full items-center gap-2 rounded-lg border border-slate-300 bg-white text-start text-sm text-slate-900 shadow-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500";

/**
 * Picks one of a list, the way every choice in the app is made: click it (or Tab to it and start
 * typing) and a small window opens with a search box over the list. Typing narrows the list by
 * name, code or CAS number, in English or Arabic; arrows move, Enter picks, Esc closes.
 * The choice is sent with the form under `name`, like a select box.
 */
export function SearchSelect({ options, name, id, value, defaultValue, onChange, placeholder, required, disabled, form, className = "", small = false, ...aria }: SearchSelectProps) {
  const t = useT();
  const listId = useId();
  const [own, setOwn] = useState(() => String(defaultValue ?? ""));
  const raw = value !== undefined ? String(value) : own;
  // Like a select box: with no empty choice, something is always chosen, the first option to start.
  const selected = options.find((o) => String(o.value) === raw);
  const current = selected || placeholder !== undefined ? raw : String(options[0]?.value ?? "");
  const chosen = selected ?? options.find((o) => String(o.value) === current);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<CSSProperties>({});
  const button = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const moved = useRef(false);

  const prepared = useMemo(() => options.map(prepare), [options]);
  // Grouped options are shown under their group only while nothing is typed: a search lists best matches first.
  const grouped = !query.trim() && options.some((o) => o.group);
  const rows = useMemo(() => {
    let found = search(options, query, prepared);
    if (grouped) {
      const order = [...new Set(options.map((o) => o.group))];
      found = [...found].sort((x, y) => order.indexOf(x.group) - order.indexOf(y.group));
    }
    const pinned = query.trim() ? options.filter((o) => o.always && !found.includes(o)) : [];
    const list: { value: string; label: string; detail?: string; group?: string; empty?: boolean }[] = [];
    if (placeholder !== undefined && !required && !query.trim()) list.push({ value: "", label: placeholder, empty: true });
    for (const o of [...found, ...pinned].slice(0, SHOWN)) list.push({ ...o, value: String(o.value) });
    return { list, more: found.length > SHOWN };
  }, [options, prepared, query, placeholder, required, grouped]);

  // Emptying the form (after a save) puts the starting choice back.
  useEffect(() => {
    const f = field.current?.form;
    if (!f) return;
    const reset = () => setOwn(String(defaultValue ?? ""));
    f.addEventListener("reset", reset);
    return () => f.removeEventListener("reset", reset);
  }, [defaultValue]);

  const show = (typed = "") => {
    if (disabled) return;
    setQuery(typed);
    const i = rows.list.findIndex((r) => r.value === current);
    setActive(typed ? 0 : Math.max(0, i));
    moved.current = false;
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    // Closed, the list is whole again, so the next opening finds the chosen row in it.
    setQuery("");
    if (refocus) button.current?.focus();
  };
  const pick = (v: string, refocus = true) => {
    if (value === undefined) setOwn(v);
    if (v !== current) onChange?.(v, query.trim());
    close(refocus);
  };

  // Placed under the box, or over it when there is more room above. On a phone it takes the top of the screen,
  // clear of the keyboard.
  useLayoutEffect(() => {
    if (!open) return;
    const at = () => {
      const r = button.current?.getBoundingClientRect();
      if (!r) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (vw < 640) {
        setPlace({ top: 8, left: 8, right: 8, maxHeight: Math.min(vh * 0.6, 460) });
        return;
      }
      const width = Math.min(Math.max(r.width, 320), vw - 16);
      const rtl = getComputedStyle(button.current!).direction === "rtl";
      const left = Math.min(Math.max(8, rtl ? r.right - width : r.left), vw - width - 8);
      const below = vh - r.bottom - 12;
      const above = r.top - 12;
      if (below < 300 && above > below) setPlace({ left, width, bottom: vh - r.top + 4, maxHeight: Math.min(above, 420) });
      else setPlace({ left, width, top: r.bottom + 4, maxHeight: Math.min(below, 420) });
    };
    at();
    window.addEventListener("resize", at);
    window.addEventListener("scroll", at, true);
    return () => {
      window.removeEventListener("resize", at);
      window.removeEventListener("scroll", at, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    searchBox.current?.focus();
    const outside = (e: PointerEvent) => {
      const el = e.target as Node;
      if (!panel.current?.contains(el) && !button.current?.contains(el)) close(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  // Keep the highlighted row in view while moving with the arrows.
  useEffect(() => {
    if (open) panel.current?.querySelector(`[data-row="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const onButtonKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (["ArrowDown", "ArrowUp", "Enter", " ", "F4"].includes(e.key)) {
      e.preventDefault();
      show();
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // Typing on the closed box opens it with what was typed.
      e.preventDefault();
      show(e.key);
    } else if (e.key === "Delete" || e.key === "Backspace") {
      if (placeholder !== undefined && !required && current) {
        e.preventDefault();
        pick("");
      }
    }
  };

  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const n = rows.list.length;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (n) setActive((a) => (a + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
      moved.current = true;
    } else if (e.key === "PageDown" || e.key === "PageUp") {
      e.preventDefault();
      if (n) setActive((a) => Math.min(n - 1, Math.max(0, a + (e.key === "PageDown" ? 8 : -8))));
      moved.current = true;
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (rows.list[active]) pick(rows.list[active].value);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") {
      // Tab keeps what was searched for and moves on to the next box, as it would from a select.
      const row = rows.list[active];
      if (row && (query.trim() || moved.current)) pick(row.value);
      else close();
    }
  };

  const list = rows.list.map((r, i) => {
    const header = grouped && r.group && r.group !== rows.list[i - 1]?.group ? r.group : null;
    const isChosen = r.value === current && !r.empty;
    return (
      <li key={`${r.value}-${i}`} role="presentation">
        {header && <div className="sticky top-0 bg-slate-50 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{header}</div>}
        <div
          id={`${listId}-${i}`}
          data-row={i}
          role="option"
          aria-selected={isChosen}
          onPointerDown={(e) => e.preventDefault()}
          onPointerMove={() => setActive(i)}
          onClick={() => pick(r.value)}
          className={`flex cursor-pointer items-start gap-2 px-3 py-2 text-sm ${i === active ? "bg-brand-50 text-brand-900" : "text-slate-800"} ${grouped && r.group ? "ps-5" : ""}`}
        >
          <span className="min-w-0 flex-1">
            <span className={`block break-words ${r.empty ? "italic text-slate-500" : ""}`}>{r.label}</span>
            {r.detail && <span className="block break-words text-xs text-slate-500">{r.detail}</span>}
          </span>
          {isChosen && <Check className="mt-0.5 size-4 shrink-0 text-brand-600" aria-hidden />}
        </div>
      </li>
    );
  });

  return (
    <div className="relative">
      <button
        ref={button}
        type="button"
        id={id}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={aria["aria-label"]}
        aria-describedby={aria["aria-describedby"]}
        onClick={() => (open ? close() : show())}
        onKeyDown={onButtonKey}
        className={`${triggerClass} ${small ? "px-2.5 py-1.5" : "px-3 py-2"} ${className}`}
      >
        <span className={`min-w-0 flex-1 truncate ${chosen && String(chosen.value) !== "" ? "" : "text-slate-400"}`}>{chosen?.label ?? placeholder ?? t("Choose…")}</span>
        <ChevronDown className="size-4 shrink-0 text-slate-400" aria-hidden />
      </button>
      {/* Carries the choice in the form. It isn't hidden, so the browser stops a form whose required choice is empty and points at it. */}
      <input
        ref={field}
        name={name}
        form={form}
        value={current}
        required={required}
        disabled={disabled}
        onChange={() => {}}
        onFocus={() => button.current?.focus()}
        tabIndex={-1}
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 h-px w-full opacity-0"
      />
      {open &&
        createPortal(
          <>
            <div className="fixed inset-0 z-40 bg-slate-900/20 sm:hidden" aria-hidden />
            <div ref={panel} style={place} className="fixed z-50 flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl" role="dialog" aria-label={aria["aria-label"] ?? t("Search")}>
              <div className="flex items-center gap-2 border-b border-slate-200 px-3">
                <Search className="size-4 shrink-0 text-slate-400" aria-hidden />
                <input
                  ref={searchBox}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActive(0);
                  }}
                  onKeyDown={onSearchKey}
                  placeholder={t("Search…")}
                  role="combobox"
                  aria-expanded
                  aria-controls={listId}
                  aria-activedescendant={rows.list[active] ? `${listId}-${active}` : undefined}
                  aria-autocomplete="list"
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full bg-transparent py-2.5 text-base text-slate-900 sm:text-sm placeholder:text-slate-400 focus:outline-none"
                />
              </div>
              <ul id={listId} role="listbox" className="min-h-0 flex-1 overflow-y-auto py-1">
                {list}
              </ul>
              {rows.list.length === 0 && <p className="px-3 py-3 text-sm text-slate-500">{t("Nothing matches “{text}”.", { text: query.trim() })}</p>}
              {rows.more && <p className="border-t border-slate-100 px-3 py-1.5 text-xs text-slate-500">{t("Showing the first {count}. Type to narrow the list.", { count: SHOWN })}</p>}
            </div>
          </>,
          document.body,
        )}
    </div>
  );
}
