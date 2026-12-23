import { CustomerSelect } from "@/components/customer-select";
import { getT } from "@/i18n/server";
import { createCustomer } from "./actions";
import { CustomerFields } from "./fields";

/** The customer box of any form, with "+ New customer" to add one without leaving the page. */
export async function CustomerPicker({ customers, defaultValue, placeholder, required }: { customers: { id: number; name: string }[]; defaultValue?: string | number; placeholder?: string; required?: boolean }) {
  const t = await getT();
  return (
    <CustomerSelect
      label={t("Customer")}
      name="customerId"
      options={customers.map((c) => ({ value: c.id, label: c.name }))}
      defaultValue={defaultValue}
      placeholder={placeholder}
      required={required}
      action={createCustomer}
      fields={<CustomerFields />}
    />
  );
}
