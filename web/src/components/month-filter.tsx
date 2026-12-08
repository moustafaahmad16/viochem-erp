"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useT } from "@/i18n/client";
import { SearchSelect } from "./search-select";

/** Picks a month for a list; the choice goes in the address (?month=2026-10) next to any other filter. */
export function MonthFilter({ months }: { months: { key: string; label: string }[] }) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const month = params.get("month") ?? "";
  return (
    <div className="w-44">
      <SearchSelect
        aria-label={t("Month")}
        value={month}
        onChange={(v) => {
          const next = new URLSearchParams(params);
          if (v) next.set("month", v);
          else next.delete("month");
          next.delete("page");
          const q = next.toString();
          router.push(q ? `${pathname}?${q}` : pathname);
        }}
        placeholder={t("All months")}
        options={[...months.map((m) => ({ value: m.key, label: m.label })), ...(month && !months.some((m) => m.key === month) ? [{ value: month, label: month }] : [])]}
        small
      />
    </div>
  );
}

