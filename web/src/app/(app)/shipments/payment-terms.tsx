"use client";

import { useState } from "react";
import { Field, Select } from "@/components/forms";
import { useT } from "@/i18n/client";

/**
 * The supplier's payment terms on a shipment: paid in advance, or on credit with the day it is due.
 * The due day is only asked for on credit. Shipments made before terms were asked for may leave it empty.
 */
export function PaymentTermsFields({ terms, dueDate, required = true }: { terms?: string | null; dueDate?: string; required?: boolean }) {
  const t = useT();
  const [chosen, setChosen] = useState(terms ?? "");
  return (
    <>
      <Select
        label={t("Supplier payment")}
        name="paymentTerms"
        value={chosen}
        onChange={setChosen}
        placeholder={t("Choose…")}
        required={required}
        options={[
          { value: "ADVANCE", label: t("In advance") },
          { value: "CREDIT", label: t("On credit") },
        ]}
        hint={chosen === "ADVANCE" ? t("Paid before the goods ship, so it is due on the order date.") : t("Paid in advance, or on credit by a set day.")}
      />
      {chosen === "CREDIT" ? (
        <Field label={t("Payment due")} name="dueDate" type="date" defaultValue={dueDate} required hint={t("The day the supplier must be paid.")} />
      ) : !chosen && !required ? (
        <Field label={t("Payment due")} name="dueDate" type="date" defaultValue={dueDate} hint={t("Choose the payment terms. Until then the due day comes from the supplier's terms.")} />
      ) : (
        <div className="hidden sm:block" />
      )}
    </>
  );
}
