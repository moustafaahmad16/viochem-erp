"use client";

import { useState } from "react";
import { ActionForm, Field, Select, Submit, type FormState } from "@/components/forms";
import { useT } from "@/i18n/client";
import { PricePanel } from "@/components/price-panel";
import { productOption } from "@/lib/pick";
import type { PriceHint } from "@/lib/services/price-history";

type Option = { id: number; code: string; name: string; publicName?: string | null; otherNames?: string | null; cas?: string | null; brand?: string | null; modelNo?: string | null; unit: string; stock: string; avgCost?: string | null; hint?: PriceHint };
type LotOption = { id: number; itemId: number; label: string; cost?: string };

/**
 * Add a product to a draft invoice. Search for it by name, code or CAS number and pick it;
 * the lot list follows the chosen product.
 */
export function LineForm({ action, items, lots, customer }: { action: (s: FormState, fd: FormData) => Promise<FormState>; items: Option[]; lots: LotOption[]; customer?: string }) {
  const t = useT();
  const [itemId, setItemId] = useState("");
  const [lotId, setLotId] = useState("");
  const [price, setPrice] = useState("");
  const item = items.find((i) => String(i.id) === itemId);
  const itemLots = item ? lots.filter((l) => l.itemId === item.id) : [];
  const lot = itemLots.find((l) => String(l.id) === lotId);

  return (
    <ActionForm action={action} className="grid gap-3 sm:grid-cols-6" resetOnSuccess onSuccess={() => { setItemId(""); setLotId(""); setPrice(""); }}>
      <Select
        label={t("Product")}
        name="itemId"
        value={itemId}
        onChange={(v) => {
          setItemId(v);
          setLotId("");
        }}
        options={items.map((i) => productOption(i, i.stock))}
        placeholder={t("Choose…")}
        className="sm:col-span-3"
        required
      />
      <Select
        label={t("Batch")}
        name="lotId"
        options={itemLots.map((l) => ({ value: l.id, label: l.label }))}
        placeholder={t("Earliest expiry first")}
        className="sm:col-span-3"
        value={lot ? lotId : ""}
        onChange={setLotId}
      />
      {item?.hint && <PricePanel hint={item.hint} avgCost={item.avgCost ?? null} price={price} unit={t(item.unit)} customer={customer} batchCost={lot?.cost} />}
      <Field label={item ? t("Quantity ({unit})", { unit: item.unit }) : t("Quantity")} name="qty" inputMode="decimal" required className="sm:col-span-2" />
      <Field label={t("Price per unit (EGP, before VAT)")} name="unitPrice" inputMode="decimal" required className="sm:col-span-2" value={price} onChange={(e) => setPrice(e.target.value)} />
      <div className="flex items-end sm:col-span-2">
        <Submit variant="secondary">{t("Add to invoice")}</Submit>
      </div>
    </ActionForm>
  );
}
