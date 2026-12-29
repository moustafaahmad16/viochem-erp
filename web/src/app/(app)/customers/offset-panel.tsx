import Decimal from "decimal.js";
import { ActionForm, Field, Select, Submit, TextArea } from "@/components/forms";
import { Card, RowLink } from "@/components/ui";
import { db } from "@/lib/db";
import { toInputDate, today } from "@/lib/dates";
import { money } from "@/lib/format";
import type { Account } from "@/lib/services/accounts";
import { getT } from "@/i18n/server";
import { Balance } from "../payments/parts";
import { linkCustomer, linkSupplier, recordOffset } from "./offset-actions";

/**
 * A company that is both a customer and a supplier. Unlinked: a box to link the two records. Linked:
 * both balances side by side and a form to set one against the other. Nothing is ever offset on its own.
 */
export async function OffsetPanel({
  from,
  customer,
  supplier,
  canEdit,
  canOffset,
}: {
  from: "customer" | "supplier";
  customer: { id: number; name: string; account: Account } | null;
  supplier: { id: number; name: string; accounts: Account[] } | null;
  canEdit: boolean;
  canOffset: boolean;
}) {
  const t = await getT();

  if (!customer || !supplier) {
    if (!canEdit) return null;
    if (from === "customer" && customer) {
      const free = await db.supplier.findMany({ where: { customer: null }, orderBy: { name: "asc" }, select: { id: true, name: true, currency: true } });
      return (
        <Card title={t("Also a supplier?")}>
          <p className="mb-3 text-sm text-slate-600">{t("If you also buy from this company, link its supplier record. Both balances then show here and you can offset one against the other.")}</p>
          <ActionForm action={linkSupplier.bind(null, customer.id)}>
            <Select label={t("Supplier")} name="supplierId" placeholder={t("Choose a supplier")} options={free.map((s) => ({ value: s.id, label: `${s.name} (${s.currency})` }))} />
            <Submit variant="secondary">{t(from === "customer" ? "Link supplier" : "Link customer")}</Submit>
          </ActionForm>
        </Card>
      );
    }
    if (from === "supplier" && supplier) {
      const free = await db.customer.findMany({ where: { supplierId: null }, orderBy: { name: "asc" }, select: { id: true, name: true } });
      return (
        <Card title={t("Also a customer?")}>
          <p className="mb-3 text-sm text-slate-600">{t("If you also sell to this company, link its customer record. Both balances then show together and you can offset one against the other.")}</p>
          <ActionForm action={linkCustomer.bind(null, supplier.id)}>
            <Select label={t("Customer")} name="customerId" placeholder={t("Choose a customer")} options={free.map((c) => ({ value: c.id, label: c.name }))} />
            <Submit variant="secondary">{t(from === "customer" ? "Link supplier" : "Link customer")}</Submit>
          </ActionForm>
        </Card>
      );
    }
    return null;
  }

  const theyOwe = customer.account.balance;
  const weOwe = supplier.accounts.filter((a) => !a.balance.isZero());
  const owing = supplier.accounts.filter((a) => a.balance.gt(0));
  const egpOnly = weOwe.every((a) => a.currency === "EGP");
  const net = theyOwe.minus(weOwe.reduce((s, a) => s.plus(a.balance), new Decimal(0)));
  const currencies = [...new Set([...owing.map((a) => a.currency), ...supplier.accounts.map((a) => a.currency)])];
  const canDo = canOffset && theyOwe.gt(0) && owing.length > 0;

  return (
    <Card title={t("Customer and supplier")}>
      <dl className="space-y-2 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-slate-600">
            {t("Owes you as a customer")}
            {from === "supplier" && <div><RowLink href={`/customers/${customer.id}`}>{customer.name}</RowLink></div>}
          </dt>
          <dd className="text-end font-medium"><Balance value={theyOwe} currency="EGP" /></dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-slate-600">
            {t("You owe them as a supplier")}
            {from === "customer" && <div><RowLink href={`/suppliers/${supplier.id}`}>{supplier.name}</RowLink></div>}
          </dt>
          <dd className="text-end font-medium">
            {weOwe.length ? weOwe.map((a) => <div key={a.currency}><Balance value={a.balance} currency={a.currency} /></div>) : <span className="text-slate-500">{t("Nothing")}</span>}
          </dd>
        </div>
        {egpOnly && (
          <div className="flex justify-between gap-3 border-t border-slate-100 pt-2">
            <dt className="font-medium">{net.gte(0) ? t("Net: they owe you") : t("Net: you owe them")}</dt>
            <dd className="text-end font-semibold">{t.egp(money(net.abs()))}</dd>
          </div>
        )}
      </dl>
      {canDo ? (
        <div className="mt-4 border-t border-slate-100 pt-4">
          <h3 className="mb-1 text-sm font-semibold">{t("Offset balances")}</h3>
          <p className="mb-3 text-xs text-slate-500">{t("Takes the amount off what they owe you and off what you owe them. No money moves, and nothing is offset unless you save it here.")}</p>
          <ActionForm action={recordOffset.bind(null, customer.id)} resetOnSuccess>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("Amount")} name="amount" inputMode="decimal" required hint={t("Up to EGP {egp} they owe you", { egp: money(theyOwe) })} />
              <Select label={t("Currency")} name="currency" defaultValue={owing[0].currency} options={currencies.map((c) => ({ value: c, label: c }))} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("Date")} name="date" type="date" defaultValue={toInputDate(today())} required />
              <Field label={t("Exchange rate")} name="fxRate" inputMode="decimal" hint={t("EGP for 1 unit. Not needed for EGP.")} />
            </div>
            <TextArea label={t("Notes")} name="notes" />
            <Submit confirm="Offset this amount between the customer and supplier accounts?">{t("Save offset")}</Submit>
          </ActionForm>
        </div>
      ) : (
        canOffset && <p className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500">{t("An offset needs both sides to owe something: they owe you as a customer and you owe them as a supplier.")}</p>
      )}
      {canEdit && from === "customer" && (
        <ActionForm action={linkSupplier.bind(null, customer.id)} className="mt-4 border-t border-slate-100 pt-3">
          <Submit variant="secondary" confirm="Unlink this customer from the supplier? Offsets already saved stay.">{t("Unlink supplier")}</Submit>
        </ActionForm>
      )}
    </Card>
  );
}
