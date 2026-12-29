import Decimal from "decimal.js";

export type LandedLine = { id: number; qty: Decimal.Value; unitPrice: Decimal.Value };

/**
 * Landed cost per unit, in EGP, for each line of a shipment.
 * Goods value is converted at the shipment's rate, then every charge (freight, duty, clearance)
 * is spread over the lines by goods value or by quantity.
 */
export function landedUnitCosts(
  lines: LandedLine[],
  fxRate: Decimal.Value,
  chargesEgp: Decimal.Value[],
  method: "VALUE" | "QUANTITY" = "VALUE",
): Map<number, Decimal> {
  const totalCharges = chargesEgp.reduce<Decimal>((sum, c) => sum.plus(c), new Decimal(0));
  const values = lines.map((l) => new Decimal(l.qty).times(l.unitPrice).times(fxRate));
  const basis = method === "VALUE" ? values : lines.map((l) => new Decimal(l.qty));
  const basisTotal = basis.reduce((sum, b) => sum.plus(b), new Decimal(0));

  const result = new Map<number, Decimal>();
  lines.forEach((line, i) => {
    const qty = new Decimal(line.qty);
    if (qty.isZero()) {
      result.set(line.id, new Decimal(0));
      return;
    }
    const share = basisTotal.isZero() ? new Decimal(0) : totalCharges.times(basis[i]).div(basisTotal);
    result.set(line.id, values[i].plus(share).div(qty));
  });
  return result;
}

export type AvailableLot = { id: number; qtyOnHand: Decimal.Value; expiryDate: Date | null; receivedDate: Date };

/**
 * Which lots to take stock from: earliest expiry first, then oldest received.
 * Lots with no expiry go last. Returns null when there isn't enough stock.
 */
export function pickLots(lots: AvailableLot[], qty: Decimal.Value): { lotId: number; qty: Decimal }[] | null {
  let remaining = new Decimal(qty);
  const ordered = [...lots].sort((a, b) => {
    const ea = a.expiryDate?.getTime() ?? Infinity;
    const eb = b.expiryDate?.getTime() ?? Infinity;
    if (ea !== eb) return ea - eb;
    return a.receivedDate.getTime() - b.receivedDate.getTime() || a.id - b.id;
  });

  const picks: { lotId: number; qty: Decimal }[] = [];
  for (const lot of ordered) {
    if (remaining.lte(0)) break;
    const onHand = new Decimal(lot.qtyOnHand);
    if (onHand.lte(0)) continue;
    const take = Decimal.min(onHand, remaining);
    picks.push({ lotId: lot.id, qty: take });
    remaining = remaining.minus(take);
  }
  return remaining.gt(0) ? null : picks;
}

/** Egyptian VAT, in %. One rate for everything VIOCHEM sells, so nobody types it in. */
export const VAT_RATE = 14;

/** The VAT rate a document of this kind carries: 14% taxed, none non-taxed. */
export const vatRateFor = (kind: "TAXED" | "NON_TAXED") => (kind === "NON_TAXED" ? 0 : VAT_RATE);

/** Withholding tax (WHT, خصم الضريبة) a customer deducts on supplies, in %, when an invoice is ticked for it. */
export const WHT_RATE = 1;

export function invoiceTotals(lines: { qty: Decimal.Value; unitPrice: Decimal.Value }[], vatRate: Decimal.Value, whtRate: Decimal.Value = 0) {
  const net = lines.reduce((sum, l) => sum.plus(new Decimal(l.qty).times(l.unitPrice)), new Decimal(0)).toDecimalPlaces(2);
  const vat = net.times(vatRate).div(100).toDecimalPlaces(2);
  const total = net.plus(vat);
  // Withholding tax is worked out on the amount before VAT. The customer pays it to the tax
  // authority for VIOCHEM, so what they owe VIOCHEM is the total less it.
  const wht = net.times(whtRate).div(100).toDecimalPlaces(2);
  return { net, vat, total, wht, due: total.minus(wht) };
}

/**
 * VAT paid at customs on imported goods. VIOCHEM reclaims it against the VAT on its sales, so it is
 * not part of what the goods cost: it goes to VAT paid on purchases (1410) instead.
 */
export const IMPORT_VAT = "Import VAT";

/**
 * Commercial and industrial profits tax (أ.ت.ص) paid at customs: tax withheld at source on the
 * import, an advance on VIOCHEM's own income tax. It is not part of what the goods cost either: it
 * goes to 1460 Withholding tax (أ.ت.ص), a current asset with a debit balance, until it is set against
 * the income tax due.
 */
export const PROFITS_TAX = "Commercial and industrial profits tax";

/** Whether a shipment cost adds to the goods' cost. Everything but import VAT and the profits tax does. */
export const addsToCost = (c: { kind: string }) => c.kind !== IMPORT_VAT && c.kind !== PROFITS_TAX;

/**
 * What a shipment's supplier bills, in the shipment's currency: the goods, plus VAT on a local
 * purchase. Imports carry no VAT here (vatRate 0): theirs is paid at customs, as a charge.
 */
export function supplierBill(sh: { lines: { qty: { toString(): string }; unitPrice: { toString(): string } }[]; vatRate?: { toString(): string } | null }) {
  const goods = sh.lines.reduce((sum, l) => sum.plus(new Decimal(l.qty.toString()).times(l.unitPrice.toString())), new Decimal(0)).toDecimalPlaces(2);
  const vat = goods.times(sh.vatRate?.toString() ?? 0).div(100).toDecimalPlaces(2);
  return { goods, vat, total: goods.plus(vat) };
}

/** The VAT % typed for a local purchase: 0 (exempt) up to 100, at most 2 decimals. */
export function checkVatRate(v: Decimal.Value) {
  let rate: Decimal;
  try {
    rate = new Decimal(v);
  } catch {
    return null;
  }
  return rate.isNaN() || rate.lt(0) || rate.gt(100) || rate.decimalPlaces() > 2 ? null : rate;
}
