import Decimal from "decimal.js";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/forms";
import { ButtonLink, Card, PageHeader, Stat } from "@/components/ui";
import { canSeeMoney, currentUser } from "@/lib/auth";
import { money } from "@/lib/format";
import { customerAccounts, supplierAccounts } from "@/lib/services/accounts";
import { deleteOffset } from "../offset-actions";
import { OffsetPanel } from "../offset-panel";
import { getT } from "@/i18n/server";
import { DateFilter, optionalDate } from "../../ledger/parts";
import { updateCustomer } from "../actions";
import { CustomerFields } from "../fields";
import { PendingCheques } from "../../cheques/pending";
import { CustomerHistory } from "../history";
import { deleteCustomerPayment, receivePayment } from "../../payments/actions";
import { accountOptions, Balance, OpenBills, ReceivePaymentForm, Statement } from "../../payments/parts";
import { userCan } from "@/lib/permissions";

export default async function CustomerPage({ params, searchParams }: PageProps<"/customers/[id]">) {
  const t = await getT();
  const id = Number((await params).id);
  const sp = await searchParams;
  const tab = String(sp.tab ?? "");
  const period = { from: optionalDate(sp.from), to: optionalDate(sp.to) };
  const [acc] = await customerAccounts({ id });
  if (!acc) notFound();
  const c = acc.customer;
  const [user, accounts, sees, linked] = await Promise.all([
    currentUser(),
    accountOptions({ egpOnly: true }),
    canSeeMoney(),
    c.supplierId ? supplierAccounts({ id: c.supplierId }).then((r) => r[0]) : null,
  ]);
  const deletes = userCan(user, "manage-money")
    ? new Map([...acc.payments.map((p) => [p.number, deleteCustomerPayment.bind(null, p.id)] as const), ...c.offsets.map((o) => [o.number, deleteOffset.bind(null, o.id)] as const)])
    : undefined;

  return (
    <>
      <PageHeader
        title={c.name}
        subtitle={[c.taxId && t("Tax no. {taxId}", { taxId: c.taxId }), c.paymentTermsDays ? t("Pays within {n} days", { n: c.paymentTermsDays }) : t("Cash on delivery")].filter(Boolean).join(" · ")}
        back={{ href: "/customers", label: t("Customers") }}
        actions={
          sees && <>
            <ButtonLink href={`/print/statements/${c.id}${sp.from || sp.to ? `?${new URLSearchParams({ from: String(sp.from ?? ""), to: String(sp.to ?? "") })}` : ""}`} variant="secondary">{t("Print statement")}</ButtonLink>
            <ButtonLink href={`/quotes/new?customer=${c.id}`} variant="secondary">{t("New quotation")}</ButtonLink>
            <ButtonLink href={`/invoices/new?customer=${c.id}`}>{t("New invoice")}</ButtonLink>
          </>
        }
      />
      {/* A role that hides money: the customer's details and requests, without a single amount. */}
      {!sees ? (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <CustomerHistory customerId={c.id} tab="requests" t={t} only="requests" />
          </div>
          <Card title={t("Details")}>
            <ActionForm action={updateCustomer.bind(null, c.id)}>
              <CustomerFields c={c} />
            </ActionForm>
          </Card>
        </div>
      ) : <>
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label={t("Balance")} value={<Balance value={acc.balance} currency="EGP" />} />
        <Stat label={t("Overdue")} value={t.egp(money(acc.overdue))} tone={acc.overdue.gt(0) ? "warn" : "default"} />
        <Stat label={t("Payment terms")} value={t("{n} days", { n: c.paymentTermsDays })} />
        <Stat
          label={t("Credit limit")}
          value={c.creditLimit ? t.egp(money(c.creditLimit)) : t("No limit")}
          hint={c.creditLimit ? (acc.balance.gt(c.creditLimit.toString()) ? t("Over the limit") : t("EGP {amount} still available", { amount: money(new Decimal(c.creditLimit.toString()).minus(acc.balance)) })) : undefined}
          tone={c.creditLimit && acc.balance.gt(c.creditLimit.toString()) ? "warn" : "default"}
        />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title={t("Unpaid invoices")} padded={false}>
            <OpenBills account={acc} />
          </Card>
          <CustomerHistory customerId={c.id} tab={tab} t={t} />
          <Card title={t("Statement")} padded={false}>
            <div className="border-b border-slate-100 px-4 py-3">
              <DateFilter from={period.from} to={period.to} />
            </div>
            <Statement account={acc} onDelete={deletes} period={period} />
          </Card>
        </div>
        <div className="space-y-6">
          <OffsetPanel
            from="customer"
            customer={{ id: c.id, name: c.name, account: acc }}
            supplier={linked ? { id: linked.supplier.id, name: linked.supplier.name, accounts: linked.accounts } : null}
            canEdit={userCan(user, "edit:customers")}
            canOffset={userCan(user, "edit:receivables") && userCan(user, "edit:payables")}
          />
          <PendingCheques customerId={c.id} />
          <Card title={t("Receive a payment")}>
            <ReceivePaymentForm action={receivePayment.bind(null, c.id)} bills={acc.bills} accounts={accounts} />
          </Card>
          <Card title={t("Details")}>
            <ActionForm action={updateCustomer.bind(null, c.id)}>
              <CustomerFields c={c} />
            </ActionForm>
          </Card>
        </div>
      </div>
      </>}
    </>
  );
}
