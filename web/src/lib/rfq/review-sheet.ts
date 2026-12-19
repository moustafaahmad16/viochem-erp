import type Decimal from "decimal.js";
import ExcelJS from "exceljs";
import { formatDate } from "@/lib/dates";
import type { LineAnalysis } from "@/lib/services/rfq";

/**
 * The Excel sheet for reviewing a request before its purchase orders are made: every product
 * that has a supplier picked (the person's choice, or the suggestion), with what it costs and
 * the quantity asked for. Rows run from the cheapest cost per unit to the dearest, compared
 * landed in Egypt in EGP so different currencies line up; products with no landed cost yet
 * (their currency has no rate) come last, by price.
 */

export type ReviewRow = {
  name: string;
  cas: string | null;
  unit: string;
  supplier: string;
  currency: string;
  unitPrice: Decimal;
  landedUnit: Decimal | null;
  /** What was asked for on the request. */
  qtyRequested: Decimal;
  /** What would be ordered: the supplier's minimum when it is more than the quantity asked for. */
  qtyOrdered: Decimal;
  amount: Decimal;
  landed: Decimal | null;
  chosen: boolean;
};

/** The products to order, cheapest cost per unit first. */
export function reviewRows(lines: (LineAnalysis & { cas?: string | null })[]): ReviewRow[] {
  const rows: ReviewRow[] = [];
  for (const line of lines) {
    const pick = line.chosen ?? line.best;
    if (!pick) continue;
    const qtyOrdered = pick.awardQty ?? pick.buyQty;
    rows.push({
      name: line.name,
      cas: line.cas ?? null,
      unit: line.unit,
      supplier: pick.supplierName,
      currency: pick.currency,
      unitPrice: pick.unitPrice,
      landedUnit: pick.landedUnit,
      qtyRequested: line.qty,
      qtyOrdered,
      amount: pick.unitPrice.times(qtyOrdered),
      landed: pick.landedUnit ? pick.landedUnit.times(qtyOrdered) : null,
      chosen: line.chosen !== null,
    });
  }
  return rows.sort((a, b) => {
    if (a.landedUnit && b.landedUnit) return a.landedUnit.cmp(b.landedUnit) || a.name.localeCompare(b.name);
    if (a.landedUnit) return -1;
    if (b.landedUnit) return 1;
    return a.unitPrice.cmp(b.unitPrice) || a.name.localeCompare(b.name);
  });
}

const COLUMNS = [
  { key: "no", title: "#", width: 5 },
  { key: "cas", title: "CAS Number", width: 14 },
  { key: "name", title: "Product", width: 38 },
  { key: "supplier", title: "Supplier", width: 26 },
  { key: "qtyRequested", title: "Qty requested", width: 14 },
  { key: "currency", title: "Currency", width: 10 },
  { key: "unitPrice", title: "Cost per unit", width: 14 },
  { key: "landedUnit", title: "Landed cost per unit (EGP)", width: 16 },
  { key: "qtyOrdered", title: "Qty to order", width: 14 },
  { key: "amount", title: "Amount", width: 14 },
  { key: "landed", title: "Landed amount (EGP)", width: 16 },
] as const;

const HEAD_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD5ECE7" } };
const NOTE_FONT: Partial<ExcelJS.Font> = { italic: true, color: { argb: "FF64748B" } };
const MONEY = "#,##0.00";

export async function buildReviewSheet(rfq: { number: string; date: Date }, rows: ReviewRow[]): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  book.creator = "VIOCHEM";
  const sheet = book.addWorksheet("Review");
  sheet.columns = COLUMNS.map((c) => ({ key: c.key, width: c.width }));

  sheet.addRow([`VIOCHEM · Review of ${rfq.number}`]).font = { bold: true, size: 14 };
  sheet.addRow([`Request date ${formatDate(rfq.date)} · ${rows.length} ${rows.length === 1 ? "product" : "products"} · cheapest landed cost per unit first`]).font = NOTE_FONT;
  sheet.addRow([]);

  const head = sheet.addRow(COLUMNS.map((c) => c.title));
  head.font = { bold: true };
  head.eachCell((cell) => {
    cell.fill = HEAD_FILL;
    cell.alignment = { wrapText: true, vertical: "middle" };
  });
  const headRow = head.number;

  const num = (v: Decimal | null) => (v == null ? null : v.toNumber());
  rows.forEach((r, i) => {
    const row = sheet.addRow({
      no: i + 1,
      cas: r.cas ?? "",
      name: r.name,
      supplier: r.chosen ? r.supplier : `${r.supplier} (suggested)`,
      qtyRequested: num(r.qtyRequested),
      currency: r.currency,
      unitPrice: num(r.unitPrice),
      landedUnit: num(r.landedUnit),
      qtyOrdered: num(r.qtyOrdered),
      amount: num(r.amount),
      landed: num(r.landed),
    });
    row.getCell("no").alignment = { horizontal: "center" };
    // The unit shows beside the number, but the cell stays a number.
    const unitFmt = `#,##0.###" ${r.unit.replace(/"/g, "")}"`;
    row.getCell("qtyRequested").numFmt = unitFmt;
    row.getCell("qtyOrdered").numFmt = unitFmt;
    for (const key of ["unitPrice", "landedUnit", "amount", "landed"]) row.getCell(key).numFmt = MONEY;
  });

  if (rows.length) {
    const landedTotal = rows.every((r) => r.landed) ? rows.reduce((s, r) => s + r.landed!.toNumber(), 0) : null;
    const total = sheet.addRow({ name: "Total", landed: landedTotal });
    total.font = { bold: true };
    total.getCell("landed").numFmt = MONEY;
  }
  sheet.views = [{ state: "frozen", ySplit: headRow }];
  sheet.autoFilter = { from: { row: headRow, column: 1 }, to: { row: headRow, column: COLUMNS.length } };
  return Buffer.from(await book.xlsx.writeBuffer());
}
