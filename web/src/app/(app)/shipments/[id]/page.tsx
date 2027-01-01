import Decimal from "decimal.js";
import { canSeeMoney } from "@/lib/auth";
import { productOption } from "@/lib/pick";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, Field, Select, Submit, TextArea } from "@/components/forms";
import { TabPills } from "@/components/tabs";
import { Badge, Card, Detail, InfoTip, PageHeader, RowLink, Table } from "@/components/ui";
import { addsToCost, IMPORT_VAT, landedUnitCosts, PROFITS_TAX, supplierBill } from "@/lib/costing";
import { toInputDate, today } from "@/lib/dates";
import { db } from "@/lib/db";
import { getT } from "@/i18n/server";
import { money, qty } from "@/lib/format";
import { supplierAccounts } from "@/lib/services/accounts";
import { advanceBalances } from "@/lib/services/advances";
import { batchesMissing, CERTIFICATE_TYPE } from "@/lib/services/batches";
import { documentTypes, isPriced, shipmentDocuments } from "@/lib/services/documents";
import { accountOptions, AccountSelect } from "../../payments/parts";
import { addCharge, addLine, correctArrivalRate, receiveShipment, removeCharge, removeDocument, removeLine, setShipmentStatus, settleCharge, splitLine, updateBatch, updateShipment, uploadDocument } from "../actions";
import { StatusBadge } from "../status";
import { PaymentTermsFields } from "../payment-terms";
import { DocumentUpload } from "./documents";
import { RemoveIconButton } from "@/components/line-buttons";

/** How each kind of cost looks in "Add a cost": green once its actual invoice is paid, yellow while only estimated, white when not added. */
const COST_STATE = {
  paid: { title: "Paid, final invoice", chip: "border-emerald-400 bg-emerald-50 text-emerald-900", dot: "bg-emerald-500", legend: "border-emerald-400 bg-emerald-100" },
  estimate: { title: "Estimate only", chip: "border-amber-400 bg-amber-50 text-amber-900", dot: "bg-amber-400", legend: "border-amber-400 bg-amber-100" },
  none: { title: "Not added yet", chip: "border-slate-300 bg-white text-slate-700", dot: "", legend: "border-slate-300 bg-white" },
} as const;
const CHARGE_KINDS = ["Freight", "Customs duty", IMPORT_VAT, PROFITS_TAX, "Customs clearance", "Insurance", "Port fees", "Demurrage", "Storage", "Inland transport", "Bank charges", "Other"];
/** Bought locally, the supplier's invoice already holds the goods and their VAT: only delivery and the like come on top. */
const LOCAL_CHARGE_KINDS = ["Inland transport", "Bank charges", "Other"];
/** The entry most costs make: into the goods, through goods in transit. */
const INTO_GOODS =
  "Entry: debit 1320 Goods in transit, credit what paid it: the bank or cash account, or the customs broker's advance (1450). It moves into 1310 Stock with the goods when they are received; added after that, it goes to the stock still on hand and to cost of sales for what was already sold. An estimate credits 2130 Import costs owed until its invoice arrives.";

/** What each kind of cost is, and the journal entry it makes, shown in the "i" beside it. */
const COST_HELP: Record<string, { what: string; entry: string }> = {
  Freight: { what: "Shipping the goods to Egypt, by sea or air. Added to the goods' cost.", entry: INTO_GOODS },
  "Customs duty": { what: "Duty paid at customs on the goods. Added to the goods' cost.", entry: INTO_GOODS },
  [IMPORT_VAT]: {
    what: "VAT paid at customs on the goods. VIOCHEM reclaims it against the VAT on its sales, so it is not part of the goods' cost.",
    entry: "Entry: debit 1410 VAT paid on purchases, credit what paid it: the bank or cash account, or the customs broker's advance (1450). An estimate credits 2130 Import costs owed until its invoice arrives.",
  },
  [PROFITS_TAX]: {
    what: "Commercial and industrial profits tax (أ.ت.ص) taken at customs. It is withheld at source, an advance on VIOCHEM's income tax, so it is not part of the goods' cost.",
    entry: "Entry: debit 1460 Withholding tax (أ.ت.ص), a current asset with a debit balance, credit what paid it: the bank or cash account, or the customs broker's advance (1450). An estimate credits 2130 Import costs owed until its invoice arrives.",
  },
  "Customs clearance": { what: "The customs broker's clearance fees. Added to the goods' cost.", entry: INTO_GOODS },
  Insurance: { what: "Insuring the goods on the way. Added to the goods' cost.", entry: INTO_GOODS },
  "Port fees": { what: "Port and handling fees. Added to the goods' cost.", entry: INTO_GOODS },
  Demurrage: { what: "The shipping line's charge for keeping its containers past the free days. Added to the goods' cost.", entry: INTO_GOODS },
  Storage: { what: "Storage at the port or a warehouse before the goods are released. Added to the goods' cost.", entry: INTO_GOODS },
  "Inland transport": { what: "Moving the goods from the port to the warehouse. Added to the goods' cost.", entry: INTO_GOODS },
  "Bank charges": { what: "Bank fees for paying the supplier or opening the letter of credit. Added to the goods' cost.", entry: INTO_GOODS },
  Other: { what: "Any other cost of bringing in this shipment. Added to the goods' cost.", entry: INTO_GOODS },
};
const STEPS = [
  { key: "ORDERED", label: "Ordered" },
  { key: "IN_TRANSIT", label: "In transit" },
  { key: "AT_CUSTOMS", label: "At customs" },
  { key: "RECEIVED", label: "Received" },
] as const;
/** Goods bought locally don't travel or pass customs. */
const LOCAL_STEPS = [STEPS[0], STEPS[3]];
const TABS = ["", "products", "documents", "details"] as const;

/**
 * One import shipment. The page opens on its costs: what the goods cost, what was paid on top
 * (freight, duty, clearance), and what each product ends up costing per unit. Products and batches,
 * documents and the shipment's details are each on their own tab, so only one thing shows at a time.
 */
export default async function ShipmentPage({ params, searchParams }: PageProps<"/shipments/[id]">) {
  const t = await getT();
  const id = Number((await params).id);
  const tabParam = String((await searchParams).tab ?? "");
  // A role that hides money has no Costs tab: the page opens on the products instead, without prices.
  const sees = await canSeeMoney();
  const tab = (TABS as readonly string[]).includes(tabParam) && (sees || tabParam) ? tabParam : sees ? "" : "products";
  const s = await db.shipment.findUnique({
    where: { id },
    include: { supplier: true, purchaseOrder: { select: { id: true, number: true } }, lines: { include: { item: true, lot: true, certificates: { select: { id: true, fileName: true, size: true } } }, orderBy: { id: "asc" } }, charges: { include: { account: true, advanceAccount: true }, orderBy: { id: "asc" } }, costAdjustments: { orderBy: [{ date: "asc" }, { id: "asc" }] }, payments: { orderBy: { date: "asc" } } },
  });
  if (!s) notFound();
  const received = s.status === "RECEIVED";
  // A local purchase: in EGP, no voyage or customs, and VAT on the supplier's invoice.
  const local = s.local;
  const kinds = local ? LOCAL_CHARGE_KINDS : CHARGE_KINDS;
  const steps = local ? LOCAL_STEPS : STEPS;
  const bill = supplierBill(s);
  const items = received || tab !== "products" ? [] : await db.item.findMany({ where: { active: true }, orderBy: { name: "asc" } });

  const d = (v: { toString(): string }) => new Decimal(v.toString());
  const fx = d(s.fxRate);
  const unitCosts = landedUnitCosts(
    s.lines.map((l) => ({ id: l.id, qty: d(l.qty), unitPrice: d(l.unitPrice) })),
    fx,
    s.charges.filter(addsToCost).map((c) => d(c.amountEgp)),
    s.allocation,
  );
  const goodsForeign = s.lines.reduce((sum, l) => sum.plus(d(l.qty).times(d(l.unitPrice))), new Decimal(0));
  const goodsEgp = goodsForeign.times(fx);
  // Import VAT is reclaimed, so it isn't part of the goods' cost.
  const charges = s.charges.filter(addsToCost).reduce((sum, c) => sum.plus(d(c.amountEgp)), new Decimal(0));
  const importVat = s.charges.filter((c) => c.kind === IMPORT_VAT).reduce((sum, c) => sum.plus(d(c.amountEgp)), new Decimal(0));
  // The profits tax (أ.ت.ص) is an advance on income tax, so it isn't part of the cost either.
  const profitsTax = s.charges.filter((c) => c.kind === PROFITS_TAX).reduce((sum, c) => sum.plus(d(c.amountEgp)), new Decimal(0));
  const estimates = s.charges.filter((c) => c.estimated);
  const estimated = estimates.reduce((sum, c) => sum.plus(d(c.amountEgp)), new Decimal(0));
  // Each kind of cost at a glance: paid in full (an actual invoice), only estimated so far, or nothing yet.
  const costState = (kind: string): "paid" | "estimate" | "none" => {
    const of = s.charges.filter((c) => c.kind === kind);
    return of.some((c) => !c.estimated) ? "paid" : of.length ? "estimate" : "none";
  };
  // Start on the first kind still to fill in, so the chosen chip doesn't hide one already paid.
  const firstKind = kinds.find((k) => costState(k) === "none") ?? kinds[0];
  // Charges can be paid in EGP, the shipment's currency, or the usual foreign currencies.
  const currencies = [...new Set(["EGP", s.currency, "USD", "EUR"])];
  // Paying the supplier at a different rate from the one the goods were costed at: a gain or loss, not product cost.
  const supplierPayments = s.payments.filter((p) => p.currency === s.currency && s.currency !== "EGP");
  const fxDifference = supplierPayments.reduce((sum, p) => sum.plus(d(p.amount).times(d(p.fxRate).minus(fx))), new Decimal(0)).toDecimalPlaces(2);
  // Each product's goods value in EGP and its share of the costs, the same split landedUnitCosts makes.
  const totalQty = s.lines.reduce((sum, l) => sum.plus(d(l.qty)), new Decimal(0));
  const breakdown = s.lines.map((l) => {
    const goods = d(l.qty).times(d(l.unitPrice)).times(fx);
    const basis = s.allocation === "VALUE" ? (goodsEgp.isZero() ? new Decimal(0) : goods.div(goodsEgp)) : totalQty.isZero() ? new Decimal(0) : d(l.qty).div(totalQty);
    return { line: l, goods, share: charges.times(basis), perUnit: unitCosts.get(l.id) ?? new Decimal(0) };
  });

  const [[supplierAcc], bankAccounts, advances, allTypes, documents, missing] = await Promise.all([supplierAccounts({ id: s.supplierId }), accountOptions(), advanceBalances(), documentTypes(), shipmentDocuments(s.id), batchesMissing(s.id)]);
  // Certificates belong to a batch, so they're uploaded with it rather than with the documents.
  // Most costs are paid in EGP, so EGP accounts come first and are chosen unless another is picked.
  bankAccounts.sort((a, b) => Number(!a.label.endsWith("(EGP)")) - Number(!b.label.endsWith("(EGP)")));
  // A customs broker can pay local costs from the money already sent to them (1450), with what each still holds.
  const accounts = advances.length
    ? [
        ...bankAccounts.map((a) => ({ ...a, group: t("Bank and cash") })),
        ...advances.map((a) => ({
          value: `adv:${a.id}`,
          label: `${a.code} ${a.name}`,
          group: t("Paid by the customs broker, from the advance"),
          detail: a.balance.gte(0) ? t("Holds EGP {amount}", { amount: money(a.balance) }) : t("Below zero: VIOCHEM owes the broker EGP {amount}", { amount: money(a.balance.neg()) }),
          keywords: "1450",
        })),
      ]
    : bankAccounts;
  const types = allTypes.filter((ty) => ty.name !== CERTIFICATE_TYPE);
  // The standard documents always show, so it's clear which are still missing; other types only once they have a file.
  // The standard documents are an import's (bill of lading, packing list…): a local purchase only lists what it has.
  const checklist = types.filter((ty) => (ty.builtIn && !local) || documents.some((doc) => doc.typeId === ty.id));
  const standard = checklist.filter((ty) => ty.builtIn && !local);
  const standardDone = standard.filter((ty) => documents.some((doc) => doc.typeId === ty.id)).length;
  const owed = supplierAcc.accounts.find((a) => a.currency === s.currency)?.bills.find((b) => b.key === `shp:${s.id}`);
  const href = (k: string) => `/shipments/${s.id}${k ? `?tab=${k}` : ""}`;
  const stepAt = steps.findIndex((x) => x.key === s.status);

  return (
    <>
      <PageHeader
        title={<span className="flex items-center gap-3">{s.ref} <StatusBadge status={s.status} /></span>}
        subtitle={<>{t("From")} <RowLink href={`/suppliers/${s.supplierId}`}>{s.supplier.name}</RowLink> · {t("ordered {date}", { date: t.date(s.orderDate) })}{s.purchaseOrder && <> · {t("From purchase order")} <RowLink href={`/purchase-orders/${s.purchaseOrder.id}`}>{s.purchaseOrder.number}</RowLink></>}</>}
        back={local ? { href: "/local-purchases", label: t("Local purchases") } : { href: "/shipments", label: t("Shipments") }}
      />

      {/* Where the shipment is. Clicking a step before "Received" moves it there. */}
      <ol className={`mb-5 grid ${local ? "grid-cols-2" : "grid-cols-4"} gap-1 text-xs sm:text-sm`} aria-label={t("Where the shipment is")}>
        {steps.map((step, i) => {
          const done = i <= stepAt;
          const cls = `flex h-full w-full items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-center ${i === stepAt ? "bg-brand-600 font-semibold text-white" : done ? "bg-brand-50 text-brand-800" : "bg-slate-100 text-slate-500"}`;
          const inner = <><span aria-hidden>{done ? "✓" : i + 1}</span> {t(step.label)}</>;
          return (
            <li key={step.key}>
              {!received && step.key !== "RECEIVED" && i !== stepAt ? (
                <form action={setShipmentStatus.bind(null, s.id, step.key)} className="h-full">
                  <button className={`${cls} hover:ring-2 hover:ring-brand-200`} title={t("Mark as {status}", { status: t(step.label) })}>{inner}</button>
                </form>
              ) : (
                <div className={cls} aria-current={i === stepAt ? "step" : undefined}>{inner}</div>
              )}
            </li>
          );
        })}
      </ol>

      {/* The cost of the shipment as one sum: goods + costs = total. */}
      {sees && <div className="mb-5 flex flex-col items-stretch gap-2 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center">
        <div className="flex-1">
          <div className="text-xs text-slate-500">{t("Goods")}</div>
          <div className="num text-start text-lg font-semibold">{t.egp(money(goodsEgp))}</div>
          {local ? (
            <div className="num text-start text-xs text-slate-500">{bill.vat.gt(0) ? t("Plus VAT {rate}%: EGP {amount}, reclaimed", { rate: s.vatRate.toString(), amount: money(bill.vat) }) : t("No VAT on the invoice")}</div>
          ) : (
            <div className="num text-start text-xs text-slate-500">{s.currency} {money(goodsForeign)} × {s.fxRate.toString()}</div>
          )}
        </div>
        <div aria-hidden className="text-center text-2xl text-slate-300">+</div>
        <div className="flex-1">
          <div className="text-xs text-slate-500">{t("Costs on top")}</div>
          <div className="num text-start text-lg font-semibold">{t.egp(money(charges))}</div>
          <div className="text-xs text-slate-500">{!estimated.isZero() ? t("Includes EGP {amount} estimated", { amount: money(estimated) }) : local ? t("Delivery and the rest, if any") : t("Freight, customs and the rest")}</div>
        </div>
        <div aria-hidden className="text-center text-2xl text-slate-300">=</div>
        <div className="flex-1 rounded-lg bg-brand-50 p-3">
          <div className="text-xs text-brand-700">{t("Total cost")}</div>
          <div className="num text-start text-xl font-bold text-brand-900">{t.egp(money(goodsEgp.plus(charges)))}</div>
          <div className="text-xs text-brand-700">{local ? t("What the goods cost, in EGP, without the VAT") : t("Everything this shipment cost, in EGP")}</div>
        </div>
      </div>}

      {/* Received at a rate entered wrong: value the goods again. What is in stock and what was sold share the change. */}
      {received && sees && !local && s.currency !== "EGP" && (
        <details className="mb-5 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
          <summary className="cursor-pointer text-sm font-medium text-brand-700">{t("Correct the arrival exchange rate")}</summary>
          <p className="mt-2 text-xs text-slate-600">
            {t("Only if the rate on the arrival day was entered wrong. The goods and what is owed to the supplier in EGP are valued again; the batches still in stock take their share of the change, and the share for goods already sold goes to cost of sales on the date below. What is owed in {currency} doesn't change.", { currency: s.currency })}
          </p>
          <ActionForm action={correctArrivalRate.bind(null, s.id)} className="mt-3 flex flex-wrap items-end gap-4">
            <Field label={t("Right exchange rate (EGP per {currency})", { currency: s.currency })} name="fxRate" inputMode="decimal" required defaultValue={s.fxRate.toString()} className="w-full sm:w-72" />
            <Field label={t("Date of the correction")} name="date" type="date" defaultValue={toInputDate(today())} required />
            <Submit variant="secondary" confirm="Value this shipment's goods again at the new rate?">{t("Correct the rate")}</Submit>
          </ActionForm>
        </details>
      )}

      {!received && (
        <div className="mb-5 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <ActionForm action={receiveShipment.bind(null, s.id)} className="flex flex-wrap items-end gap-4">
            <div className="min-w-60 flex-1">
              <div className="font-semibold text-slate-800">{t("Goods arrived at the warehouse?")}</div>
              {missing.length > 0 ? (
                <p className="mt-1 text-sm text-amber-800">
                  {t("Every batch needs its batch number first. {n} still missing.", { n: missing.length })}{" "}
                  <Link href={href("products")} className="font-medium text-brand-700 hover:underline">{t("Fill them in")}</Link>
                </p>
              ) : (
                <p className="mt-1 text-sm text-slate-600">{sees ? t("Receive the shipment and every batch goes into stock, ready to sell, at the cost per unit below.") : t("Receive the shipment and every batch goes into stock, ready to sell.")}</p>
              )}
            </div>
            <Field label={t("Arrival date")} name="arrivalDate" type="date" defaultValue={toInputDate(today())} required />
            {sees && s.currency !== "EGP" && (
              <Field
                label={t("Exchange rate on arrival day (EGP per {currency})", { currency: s.currency })}
                name="fxRate"
                defaultValue={s.fxRate.toString()}
                inputMode="decimal"
                required
                className="w-full sm:w-72"
                hint={t("This fixes what the goods cost. If the rate changes before you pay the supplier, the difference goes to profit and loss.")}
              />
            )}
            {local ? (
              <Submit confirm="Receive these goods into stock? Products can't be changed after this.">{t("Receive goods")}</Submit>
            ) : (
              <Submit confirm="Receive this shipment into stock? Products can't be changed after this.">{t("Receive shipment")}</Submit>
            )}
          </ActionForm>
        </div>
      )}

      <div className="mb-4">
        <TabPills
          tabs={[
            { key: "", label: t("Costs"), count: s.charges.length },
            { key: "products", label: t("Products and batches"), count: s.lines.length },
            { key: "documents", label: t("Documents"), count: local ? documents.length : standardDone },
            { key: "details", label: t("Details") },
          ].filter((x) => sees || x.key !== "")}
          current={tab}
          href={href}
        />
      </div>

      {sees && tab === "" && (
        <div className="grid items-start gap-6 lg:grid-cols-5">
          <Card title={local ? t("Costs paid on top of the supplier's invoice") : t("Costs paid for this shipment")} className="lg:col-span-3" padded={false}>
            <Table
              head={<tr><th className="text-start">{t("What")}</th><th className="num">{t("Amount (EGP)")}</th><th /></tr>}
              empty={local ? t("Nothing added. Add delivery or other costs only if you paid them yourself, apart from the supplier's invoice.") : t("Nothing added yet. Add each bill as it comes: freight, customs duty, clearance.")}
              footer={
                s.charges.length > 0 ? (
                  <>
                    <tr><td>{t("Total added to the goods' cost")}</td><td className="num">{money(charges)}</td><td /></tr>
                    {importVat.gt(0) && <tr><td className="font-normal text-slate-600">{t("Import VAT, reclaimed and not part of the cost")}</td><td className="num font-normal text-slate-600">{money(importVat)}</td><td /></tr>}
                    {profitsTax.gt(0) && <tr><td className="font-normal text-slate-600">{t("Profits tax (أ.ت.ص), withheld and not part of the cost")}</td><td className="num font-normal text-slate-600">{money(profitsTax)}</td><td /></tr>}
                  </>
                ) : undefined
              }
            >
              {s.charges.map((c) => (
                <tr key={c.id}>
                  <td>
                    <span className="font-medium">{t(c.kind)}</span>{c.description && <span className="text-slate-500"> · {c.description}</span>}
                    {c.estimated && <span className="ms-2"><Badge color="amber">{t("Estimate")}</Badge></span>}
                    {c.kind === IMPORT_VAT && <div className="text-xs text-slate-500">{t("Goes to VAT paid on purchases (1410), to reclaim against the VAT on sales.")}</div>}
                    {c.kind === PROFITS_TAX && <div className="text-xs text-slate-500">{t("Goes to withholding tax (أ.ت.ص, 1460), to set against income tax.")}</div>}
                    {c.currency !== "EGP" && <div className="num text-start text-xs text-slate-500">{c.currency} {money(c.amount)} × {c.fxRate.toString()}</div>}
                    {c.estimated ? (
                      <div className="text-xs text-amber-800">{t("Invoice not here yet. The goods carry this estimate until it comes.")}</div>
                    ) : (
                      <>
                        {!c.advanceAccount && (c.date || c.account) && <div className="text-xs text-slate-500">{t("Paid {details}", { details: [t.date(c.date), c.account && t("from {account}", { account: c.account.name })].filter(Boolean).join(" ") })}</div>}
                        {c.advanceAccount && (
                          <div className="text-xs text-slate-500">
                            {t("Paid {details}", { details: t.date(c.date) })} {t("by the customs broker, from")}{" "}
                            <Link href={`/ledger/${encodeURIComponent(c.advanceAccount.code)}`} className="font-medium text-brand-700 hover:underline">{c.advanceAccount.code} {c.advanceAccount.name}</Link>
                          </div>
                        )}
                        {c.estimateEgp && <div className="text-xs text-slate-500">{t("Estimated EGP {estimate}, actual EGP {actual}", { estimate: money(c.estimateEgp), actual: money(c.amountEgp) })}</div>}
                        {c.paidFxRate && <div className="text-xs text-slate-500">{t("Paid at {rate}. The rate difference is an exchange gain or loss, not product cost.", { rate: c.paidFxRate.toString() })}</div>}
                      </>
                    )}
                    {c.estimated && (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-xs font-medium text-brand-700">{t("Enter the actual invoice")}</summary>
                        <ActionForm action={settleCharge.bind(null, s.id, c.id)} className="mt-2 grid gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-2">
                          <Field label={t("Actual amount")} name="amount" inputMode="decimal" required defaultValue={c.amount.toString()} />
                          {/* The invoice can come in another currency than the estimate, e.g. estimated in EGP and paid in USD. */}
                          <Select label={t("Currency")} name="currency" defaultValue={c.currency} options={[...new Set([c.currency, ...currencies])].map((v) => ({ value: v, label: v }))} />
                          <Field
                            label={t("Exchange rate on the day paid (EGP per 1)")}
                            name="fxRate"
                            inputMode="decimal"
                            placeholder={t("Only if not EGP")}
                            defaultValue={c.currency !== "EGP" ? c.fxRate.toString() : ""}
                            hint={
                              c.currency !== "EGP"
                                ? t("In {currency}, the cost stays at the estimate's rate and any difference is an exchange gain or loss. In another currency, the cost is at this rate.", { currency: c.currency })
                                : t("If you paid in another currency, choose it and enter the rate: the cost is valued at this rate.")
                            }
                          />
                          <AccountSelect label="Paid from" accounts={accounts} />
                          <Field label={t("Paid on")} name="date" type="date" defaultValue={toInputDate(today())} required />
                          <Field label={t("Note (optional)")} name="description" defaultValue={c.description ?? ""} className="sm:col-span-2" />
                          <div><Submit variant="secondary">{t("Save actual invoice")}</Submit></div>
                        </ActionForm>
                      </details>
                    )}
                  </td>
                  <td className="num">{money(c.amountEgp)}</td>
                  <td className="whitespace-nowrap text-end">
                    <ActionForm action={removeCharge.bind(null, s.id, c.id)} className="">
                      <RemoveIconButton label={t("Remove")} />
                    </ActionForm>
                  </td>
                </tr>
              ))}
            </Table>
            {s.costAdjustments.length > 0 && (
              <div className="border-t border-slate-100 px-5 py-3">
                <h3 className="mb-1 text-sm font-semibold text-slate-800">{t("Cost changes after the goods arrived")}</h3>
                <p className="mb-2 text-xs text-slate-500">{t("The part for goods still in stock went into their cost. The part for goods already sold went to cost of sales, so past invoices keep their profit.")}</p>
                <ul className="space-y-1 text-sm">
                  {s.costAdjustments.map((a) => (
                    <li key={a.id} className="flex flex-wrap justify-between gap-x-4">
                      <span>{t.date(a.date)} · {adjustmentMemo(t, a.memo)}</span>
                      <span className="num text-xs text-slate-600">{t("Stock {stock} · Cost of sales {cogs}", { stock: money(a.stockEgp), cogs: money(a.cogsEgp) })}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="border-t border-slate-100 bg-slate-50/60 p-4">
              <h3 className="mb-3 text-sm font-semibold text-slate-800">{t("Add a cost")}</h3>
              {/* "group" lets the account field hide itself while "estimate" is picked: an estimate isn't paid yet. */}
              <ActionForm action={addCharge.bind(null, s.id)} className="group space-y-3" resetOnSuccess>
                <fieldset>
                  <legend className="mb-1.5 text-sm text-slate-700">{t("What was it for?")}</legend>
                  <div className="flex flex-wrap gap-2">
                    {kinds.map((k) => {
                      const state = costState(k);
                      return (
                        <span key={k} className="inline-flex items-center gap-1">
                        <label
                          title={t(COST_STATE[state].title)}
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm hover:border-brand-400 has-[:checked]:border-brand-600 has-[:checked]:bg-brand-600 has-[:checked]:text-white has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-300 ${COST_STATE[state].chip}`}
                        >
                          <input type="radio" name="kind" value={k} defaultChecked={k === firstKind} className="sr-only" />
                          {state !== "none" && <span aria-hidden className={`size-2 rounded-full ${COST_STATE[state].dot}`} />}
                          {t(k)}
                          <span className="sr-only"> · {t(COST_STATE[state].title)}</span>
                        </label>
                        <InfoTip label={t("About {kind}", { kind: t(k) })}>
                          <span className="block font-semibold text-slate-900">{t(k)}</span>
                          <span className="mt-1 block">{t(COST_HELP[k].what)}</span>
                          <span className="mt-1.5 block text-slate-600">{t(COST_HELP[k].entry)}</span>
                        </InfoTip>
                        </span>
                      );
                    })}
                  </div>
                  <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                    {(["paid", "estimate", "none"] as const).map((st) => (
                      <span key={st} className="inline-flex items-center gap-1.5">
                        <span aria-hidden className={`size-2.5 rounded-full border ${COST_STATE[st].legend}`} />
                        {t(COST_STATE[st].title)}
                      </span>
                    ))}
                  </p>
                </fieldset>
                <fieldset>
                  <legend className="mb-1.5 text-sm text-slate-700">{t("Is the invoice here?")}</legend>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { value: "paid", label: t("Yes, paid") },
                      { value: "estimate", label: t("Not yet, enter an estimate") },
                    ].map((o, i) => (
                      <label key={o.value} className="cursor-pointer rounded-full border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:border-brand-400 has-[:checked]:border-brand-600 has-[:checked]:bg-brand-600 has-[:checked]:text-white has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-300">
                        <input type="radio" name="status" value={o.value} defaultChecked={i === 0} className={`sr-only ${o.value === "estimate" ? "estimate-choice" : ""}`} />
                        {o.label}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label={t("Amount")} name="amount" inputMode="decimal" required placeholder={t("e.g. {value}", { value: "25000" })} />
                  <Select label={t("Currency")} name="currency" defaultValue="EGP" options={currencies.map((c) => ({ value: c, label: c }))} />
                  <Field label={t("Exchange rate (EGP per 1)")} name="fxRate" inputMode="decimal" placeholder={t("Only if not EGP")} hint={t("The rate on the day paid. For an estimate, today's rate.")} />
                  <div className="group-has-[.estimate-choice:checked]:hidden">
                    <AccountSelect label="Paid from" accounts={accounts} />
                  </div>
                  <Field label={t("Date")} name="date" type="date" defaultValue={toInputDate(today())} />
                </div>
                <p className="hidden text-xs text-slate-500 group-has-[.estimate-choice:checked]:block">{t("You'll choose the bank or cash account when the actual invoice arrives.")}</p>
                <Field label={t("Note (optional)")} name="description" placeholder={t("e.g. {value}", { value: t("Bill no. 1234") })} />
                {received && <p className="text-xs text-slate-500">{t("This shipment is received. A cost added or changed now goes into the batches still in stock; the share for goods already sold goes to cost of sales.")}</p>}
                <Submit>{t("Add cost")}</Submit>
              </ActionForm>
            </div>
          </Card>

          <Card title={t("What each product costs you")} className="lg:col-span-2" padded={false}>
            {s.lines.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-slate-500">
                {t("Add the products first.")} <Link href={href("products")} className="font-medium text-brand-700 hover:underline">{t("Products and batches")}</Link>
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {breakdown.map(({ line: l, goods, share, perUnit }) => (
                  <li key={l.id} className="px-5 py-3">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="font-medium">{l.item.name}{l.supplierBatchNo && <span className="ms-1.5 text-xs font-normal text-slate-500">{t("Batch {no}", { no: l.supplierBatchNo })}</span>}</span>
                      <span className="num whitespace-nowrap text-base font-semibold text-brand-900">{t.egp(money(perUnit))} <span className="text-xs font-normal text-slate-500">/ {t(l.item.unit)}</span></span>
                    </div>
                    <div className="num mt-0.5 whitespace-normal text-start text-xs text-slate-500">
                      {qty(l.qty)} {t(l.item.unit)} · {t("goods")} {money(goods)} + {t("costs")} {money(share)} = {money(goods.plus(share))}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
              {s.allocation === "VALUE"
                ? t("Costs are shared by value: a product worth half the goods carries half the costs.")
                : t("Costs are shared by quantity: each kg carries the same amount of the costs.")}{" "}
              {!received && <Link href={href("details")} className="text-brand-700 hover:underline">{t("Change")}</Link>}
            </p>
          </Card>
        </div>
      )}

      {tab === "products" && (
        <Card
          title={t("Products and batches")}
          actions={!received && s.lines.length > 0 && <span className={`text-xs ${missing.length ? "text-amber-700" : "text-emerald-700"}`}>{missing.length ? t("{n} batches still need their batch number", { n: missing.length }) : t("Every batch has its batch number")}</span>}
          padded={false}
        >
          {s.lines.length === 0 && <p className="px-5 py-6 text-center text-sm text-slate-500">{t("No products yet. Add the products from the supplier's invoice below.")}</p>}
          <ul className="divide-y divide-slate-100">
            {s.lines.map((l) => {
              const cert = l.certificates[0];
              const needs = !l.supplierBatchNo;
              return (
                <li key={l.id} className="px-5 py-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                    <div className="font-medium">
                      <RowLink href={`/products/${l.itemId}`}>{l.item.name}</RowLink>
                      {l.supplierBatchNo && <span className="ms-2 text-sm font-normal text-slate-600">{t("Batch {no}", { no: l.supplierBatchNo })}</span>}
                    </div>
                    <div className="flex flex-wrap items-baseline gap-x-5 text-sm">
                      <span className="num">{qty(l.qty)} {t(l.item.unit)}</span>
                      {sees && <span className="num text-slate-600">{s.currency} {money(l.unitPrice, 2)}</span>}
                      {l.lot ? (
                        <RowLink href={`/stock/batches/${l.lot.id}`}>{t("In stock")}</RowLink>
                      ) : (
                        <form action={removeLine.bind(null, s.id, l.id)}>
                          <button className="text-xs text-slate-400 hover:text-red-600">{t("Remove")}</button>
                        </form>
                      )}
                    </div>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                    {l.manufactureDate && <span>{t("Made {date}", { date: t.date(l.manufactureDate) })}</span>}
                    {l.expiryDate && <span>{t("Expires {date}", { date: t.date(l.expiryDate) })}</span>}
                    {cert ? (
                      <a href={`/shipments/${s.id}/documents/${cert.id}`} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">✓ {t("Test certificate")}: {cert.fileName} <span className="text-slate-500">({fileSize(cert.size)})</span></a>
                    ) : (
                      <Badge color="gray">{t("No certificate (optional)")}</Badge>
                    )}
                    {!l.supplierBatchNo && <Badge color="amber">{t("No batch number")}</Badge>}
                  </div>
                  {(!received || !cert) && (
                    <details className="mt-2 text-sm" open={!received && needs}>
                      <summary className="cursor-pointer text-xs font-medium text-brand-700">{received ? t("Add the certificate") : t("Edit batch number, dates and certificate")}</summary>
                      <ActionForm action={updateBatch.bind(null, s.id, l.id)} className="mt-2 grid gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-12">
                        {!received && (
                          <>
                            <Field label={t("Batch no.")} name="supplierBatchNo" defaultValue={l.supplierBatchNo ?? ""} placeholder={t("From the certificate")} className="sm:col-span-4" />
                            <Field label={t("Manufactured")} name="manufactureDate" type="date" defaultValue={toInputDate(l.manufactureDate)} className="sm:col-span-4" />
                            <Field label={t("Expiry date")} name="expiryDate" type="date" defaultValue={toInputDate(l.expiryDate)} className="sm:col-span-4" />
                          </>
                        )}
                        <Field label={t("Test certificate (optional)")} name="certificate" type="file" accept=".pdf,image/*" className="sm:col-span-8" hint={cert ? t("Choosing a file replaces the one uploaded.") : t("The supplier's certificate of analysis for this batch. PDF or photo, up to 15 MB.")} />
                        <div className="flex items-end sm:col-span-4">
                          <Submit variant="secondary">{t("Save batch")}</Submit>
                        </div>
                      </ActionForm>
                      {!received && Number(l.qty) > 0 && (
                        <ActionForm action={splitLine.bind(null, s.id, l.id)} className="mt-2 flex flex-wrap items-end gap-3 px-3">
                          <Field label={t("Part of this came in another batch? Quantity in the other batch ({unit})", { unit: t(l.item.unit) })} name="qty" inputMode="decimal" required placeholder={t("Less than {qty}", { qty: qty(l.qty) })} />
                          <Submit variant="secondary">{t("Split into a new batch")}</Submit>
                        </ActionForm>
                      )}
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
          {/* A new line needs its price, so a role that hides money leaves adding products to someone else. */}
          {!received && sees && (
            <details className="border-t border-slate-100 p-4" open={s.lines.length === 0}>
              <summary className="cursor-pointer text-sm font-semibold text-brand-700">+ {t("Add a product")}</summary>
              <p className="my-3 text-xs text-slate-500">{t("Add one line per batch. If a product came in two batches, add it twice, each with its own batch number and certificate.")}</p>
              <ActionForm action={addLine.bind(null, s.id)} className="grid gap-3 sm:grid-cols-6" resetOnSuccess>
                <Select label={t("Product")} name="itemId" options={items.map((i) => productOption(i))} className="sm:col-span-3" required placeholder={t("Choose…")} />
                <Field label={t("Quantity")} name="qty" inputMode="decimal" required placeholder={t("e.g. {value}", { value: "500" })} />
                <Field label={t("Price ({currency})", { currency: s.currency })} name="unitPrice" inputMode="decimal" required placeholder={t("Per unit, as invoiced")} className="sm:col-span-2" />
                <Field label={t("Batch no.")} name="supplierBatchNo" placeholder={t("From the certificate")} className="sm:col-span-2" />
                <Field label={t("Manufactured")} name="manufactureDate" type="date" className="sm:col-span-2" />
                <Field label={t("Expiry date")} name="expiryDate" type="date" className="sm:col-span-2" />
                <Field label={t("Test certificate (optional)")} name="certificate" type="file" accept=".pdf,image/*" className="sm:col-span-4" hint={t("Optional. You can also add it later, even after receiving.")} />
                <div className="flex items-end sm:col-span-2">
                  <Submit variant="secondary">{t("Add product")}</Submit>
                </div>
              </ActionForm>
            </details>
          )}
        </Card>
      )}

      {tab === "documents" && (
        <Card title={t("Documents")} actions={!local && <span className="text-xs text-slate-500">{t("{done} of {total} standard documents uploaded", { done: standardDone, total: standard.length })}</span>} padded={false}>
          {local && checklist.length === 0 && <p className="px-5 py-6 text-center text-sm text-slate-500">{t("No documents yet. Upload the supplier's invoice or delivery note if you want it kept here.")}</p>}
          <ul className="divide-y divide-slate-100">
            {checklist.map((ty) => {
              const files = documents.filter((doc) => doc.typeId === ty.id);
              return (
                <li key={ty.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-5 py-3 text-sm">
                  <div className="flex items-center gap-2 font-medium text-slate-800">
                    <span aria-hidden className={files.length ? "text-emerald-600" : "text-slate-300"}>{files.length ? "✓" : "○"}</span>
                    {ty.builtIn ? t(ty.name) : ty.name}
                  </div>
                  <div className="space-y-1 text-end">
                    {files.length === 0 && <span className="text-xs text-slate-400">{t("Not uploaded yet")}</span>}
                    {files.map((doc) => (
                      <div key={doc.id} className="flex items-center justify-end gap-3">
                        {sees || !isPriced(ty) ? (
                          <a href={`/shipments/${s.id}/documents/${doc.id}`} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">{doc.fileName}</a>
                        ) : (
                          <span className="text-slate-600" title={t("It shows the supplier's prices, which your role doesn't see.")}>{doc.fileName}</span>
                        )}
                        <span className="text-xs text-slate-500">{fileSize(doc.size)} · {t.date(doc.uploadedAt)}</span>
                        <form action={removeDocument.bind(null, s.id, doc.id)}>
                          <button className="text-xs text-slate-400 hover:text-red-600">{t("Remove")}</button>
                        </form>
                      </div>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="border-t border-slate-100 p-4">
            <DocumentUpload action={uploadDocument.bind(null, s.id)} types={types} />
          </div>
        </Card>
      )}

      {tab === "details" && (
        <div className="grid items-start gap-6 lg:grid-cols-3">
          <Card title={t("Details")} className="lg:col-span-2">
            {received && (
              <dl className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {sees && !local && <Detail label={t("Exchange rate")}>{s.fxRate.toString()} EGP / {s.currency}</Detail>}
                <Detail label={t("Arrived")}>{t.date(s.arrivalDate)}</Detail>
                {sees && <Detail label={t("Charges spread by")}>{s.allocation === "VALUE" ? t("Value") : t("Quantity")}</Detail>}
              </dl>
            )}
            <ActionForm action={updateShipment.bind(null, s.id)} className="grid gap-4 sm:grid-cols-2">
              {!received && (
                <>
                  <input type="hidden" name="status" value={s.status} />
                  {sees && <>
                  {local ? <input type="hidden" name="fxRate" value="1" /> : <Field label={t("Exchange rate (EGP per {currency})", { currency: s.currency })} name="fxRate" defaultValue={s.fxRate.toString()} inputMode="decimal" required hint={t("Your best estimate until the goods arrive. It is fixed at the rate on the arrival day.")} />}
                  <Select
                    label={t("Spread charges by")}
                    name="allocation"
                    defaultValue={s.allocation}
                    options={[{ value: "VALUE", label: t("Value of each product") }, { value: "QUANTITY", label: t("Quantity (kg) of each product") }]}
                    hint={t("How freight, duty and other costs are shared between products")}
                  />
                  </>}
                  <Field label={t("Order date")} name="orderDate" type="date" defaultValue={toInputDate(s.orderDate)} required />
                </>
              )}
              <Field label={t("Supplier invoice no.")} name="supplierInvoiceNo" defaultValue={s.supplierInvoiceNo ?? ""} />
              <Field label={t("Supplier invoice date")} name="invoiceDate" type="date" defaultValue={toInputDate(s.invoiceDate)} hint={t("From this date the goods are owed to the supplier. Empty means the order date.")} />
              {local ? (
                sees && <Field label={t("VAT on the supplier's invoice (%)")} name="vatRate" inputMode="decimal" defaultValue={s.vatRate.toString()} required hint={t("Usually 14. Enter 0 if the invoice has no VAT. It is reclaimed against the VAT on your sales.")} />
              ) : (
                <Field label={t("ACID number")} name="acidNumber" defaultValue={s.acidNumber ?? ""} inputMode="numeric" hint={t("The 19-digit number from Nafeza.")} />
              )}
              <PaymentTermsFields terms={s.paymentTerms} dueDate={toInputDate(s.dueDate)} required={!!s.paymentTerms} />
              {!local && <Field label={t("Departure (ETD)")} name="etd" type="date" defaultValue={toInputDate(s.etd)} />}
              {!local && <Field label={t("Expected (ETA)")} name="eta" type="date" defaultValue={toInputDate(s.eta)} />}
              <TextArea label={t("Notes")} name="notes" defaultValue={s.notes ?? ""} className="sm:col-span-2" />
              <div><Submit variant="secondary">{t("Save")}</Submit></div>
            </ActionForm>
          </Card>
          {sees && owed && (
            <Card title={t("Payment to supplier")} actions={<RowLink href={`/suppliers/${s.supplierId}`}>{t("Pay")}</RowLink>}>
              <dl className="grid grid-cols-2 gap-3">
                <Detail label={t("Terms")}>{s.paymentTerms === "ADVANCE" ? t("In advance") : s.paymentTerms === "CREDIT" ? t("On credit") : <span className="text-amber-700">{t("Not set")}</span>}</Detail>
                <Detail label={t("Due")}>{t.date(owed.dueDate)}</Detail>
                {local && <Detail label={t("Invoice total with VAT (EGP)")}>{money(bill.total)}</Detail>}
                {local && <Detail label={t("Of which VAT ({rate}%)", { rate: s.vatRate.toString() })}>{money(bill.vat)}</Detail>}
                <Detail label={t("Paid ({currency})", { currency: s.currency })}>{money(owed.paid)}</Detail>
                <Detail label={t("Still owed ({currency})", { currency: s.currency })}>{owed.outstanding.gt(0) ? money(owed.outstanding) : t("Paid in full")}</Detail>
                {supplierPayments.length > 0 && (
                  <Detail label={t("Exchange difference")}>
                    {fxDifference.isZero() ? t("None") : <span className={fxDifference.gt(0) ? "text-red-700" : "text-emerald-700"}>{t.egp(money(fxDifference.abs()))} {fxDifference.gt(0) ? t("loss") : t("gain")}</span>}
                  </Detail>
                )}
              </dl>
              {supplierPayments.length > 0 && !fxDifference.isZero() && (
                <p className="mt-3 text-xs text-slate-500">
                  {t("The goods are costed at {rate}. Paying at another rate is booked as an exchange gain or loss in profit and loss, so the product cost doesn't change.", { rate: s.fxRate.toString() })}
                </p>
              )}
            </Card>
          )}
        </div>
      )}
    </>
  );
}

/** Cost adjustment notes are written in English with the charge's name after a "·". */
function adjustmentMemo(t: Awaited<ReturnType<typeof getT>>, memo: string) {
  const [what, ...rest] = memo.split(" · ");
  return [t.message(what), ...rest.map((r) => t(r))].join(" · ");
}

function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
