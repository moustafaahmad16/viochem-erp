import Decimal from "decimal.js";
import ExcelJS from "exceljs";
import { db } from "@/lib/db";
import { byName } from "@/lib/sort";
import type { T } from "@/i18n/core";

/**
 * The confirmation sheet for a request for quotation, downloaded before the supplier sheet goes
 * out: every product on the request, A to Z, with the quantity asked for and what one unit cost
 * the last time it was bought, in the currency it was bought in (USD for an import paid in dollars,
 * EGP for one bought in pounds or for opening stock). It gives a rough idea of what the order will cost.
 */

export type ItemCost = { currency: string; unitPrice: Decimal; date: Date };

/** What each product cost the last time it came in: the newest batch received. */
export async function lastCosts(itemIds: number[]): Promise<Map<number, ItemCost>> {
  const lots = await db.lot.findMany({
    where: { itemId: { in: itemIds } },
    include: { shipmentLine: { include: { shipment: { select: { currency: true } } } } },
    orderBy: [{ receivedDate: "desc" }, { id: "desc" }],
  });
  const out = new Map<number, ItemCost>();
  for (const lot of lots) {
    if (out.has(lot.itemId)) continue;
    out.set(
      lot.itemId,
      lot.shipmentLine
        ? { currency: lot.shipmentLine.shipment.currency, unitPrice: new Decimal(lot.shipmentLine.unitPrice.toString()), date: lot.receivedDate }
        : { currency: "EGP", unitPrice: new Decimal(lot.unitCostEgp.toString()), date: lot.receivedDate },
    );
  }
  return out;
}

export type ConfirmRow = { name: string; cas: string | null; unit: string; qty: Decimal; cost: ItemCost | null; total: Decimal | null };

export function confirmRows(lines: { itemId: number; qty: { toString(): string }; item: { name: string; casNumber: string | null; unit: string } }[], costs: Map<number, ItemCost>): ConfirmRow[] {
  return byName(lines, (l) => l.item.name).map((l) => {
    const qty = new Decimal(l.qty.toString());
    const cost = costs.get(l.itemId) ?? null;
    return { name: l.item.name, cas: l.item.casNumber, unit: l.item.unit, qty, cost, total: cost ? cost.unitPrice.times(qty) : null };
  });
}

/** Totals by currency: dollars and pounds are never added together. */
export function totalsByCurrency(rows: ConfirmRow[]) {
  const by = new Map<string, Decimal>();
  for (const r of rows) if (r.cost && r.total) by.set(r.cost.currency, (by.get(r.cost.currency) ?? new Decimal(0)).plus(r.total));
  return [...by].map(([currency, amount]) => ({ currency, amount })).sort((a, b) => (a.currency === "EGP" ? 1 : b.currency === "EGP" ? -1 : a.currency.localeCompare(b.currency)));
}

const HEAD_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD5ECE7" } };
const TOTAL_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
const NOTE_FONT: Partial<ExcelJS.Font> = { italic: true, color: { argb: "FF64748B" } };
const MONEY = "#,##0.00";

export async function buildConfirmSheet(rfq: { number: string; date: Date }, rows: ConfirmRow[], t: T): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  book.creator = "VIOCHEM";
  const sheet = book.addWorksheet("Confirmation", { views: [{ rightToLeft: t.dir === "rtl" }] });
  const columns = [
    { key: "no", title: "#", width: 5 },
    { key: "name", title: t("Product"), width: 40 },
    { key: "cas", title: t("CAS"), width: 14 },
    { key: "qty", title: t("Quantity"), width: 14 },
    { key: "currency", title: t("Currency"), width: 10 },
    { key: "unitCost", title: t("Cost per unit"), width: 14 },
    { key: "total", title: t("Total"), width: 16 },
    { key: "date", title: t("Last bought"), width: 14 },
  ];
  sheet.columns = columns.map((c) => ({ key: c.key, width: c.width }));

  sheet.addRow([`VIOCHEM · ${t("Confirmation sheet")} · ${rfq.number}`]).font = { bold: true, size: 14 };
  sheet.addRow([t.date(rfq.date)]).font = NOTE_FONT;
  sheet.addRow([t("Cost per unit is what each product cost the last time it was bought, in the currency it was bought in.")]).font = NOTE_FONT;
  sheet.addRow([]);

  const head = sheet.addRow(columns.map((c) => c.title));
  head.font = { bold: true };
  head.eachCell((cell) => {
    cell.fill = HEAD_FILL;
    cell.alignment = { wrapText: true, vertical: "middle" };
  });
  const headRow = head.number;

  rows.forEach((r, i) => {
    const row = sheet.addRow({
      no: i + 1,
      name: r.name,
      cas: r.cas ?? "",
      qty: r.qty.toNumber(),
      currency: r.cost?.currency ?? "",
      unitCost: r.cost ? r.cost.unitPrice.toNumber() : t("Never bought"),
      total: r.total ? r.total.toNumber() : null,
      date: r.cost ? t.date(r.cost.date) : "",
    });
    row.getCell("no").alignment = { horizontal: "center" };
    // The unit shows beside the number, but the cell stays a number.
    row.getCell("qty").numFmt = `#,##0.###" ${t(r.unit).replace(/"/g, "")}"`;
    row.getCell("unitCost").numFmt = MONEY;
    row.getCell("total").numFmt = MONEY;
    if (!r.cost) row.getCell("unitCost").font = NOTE_FONT;
  });

  const totals = totalsByCurrency(rows);
  if (totals.length) sheet.addRow([]);
  for (const x of totals) {
    const row = sheet.addRow({ name: t("Total in {currency}", { currency: x.currency }), currency: x.currency, total: x.amount.toNumber() });
    row.font = { bold: true };
    row.getCell("total").numFmt = MONEY;
    row.eachCell((cell) => (cell.fill = TOTAL_FILL));
  }
  const missing = rows.filter((r) => !r.cost).length;
  if (missing) sheet.addRow({ name: t("{n} products never bought before are not in the totals.", { n: missing }) }).font = NOTE_FONT;

  sheet.views = [{ state: "frozen", ySplit: headRow, rightToLeft: t.dir === "rtl" }];
  return Buffer.from(await book.xlsx.writeBuffer());
}
