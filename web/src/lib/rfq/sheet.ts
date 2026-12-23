import ExcelJS from "exceljs";
import { readDate, type Cell } from "@/lib/import/kinds";
import { byName } from "@/lib/sort";

/**
 * The Excel sheet sent to suppliers for a request for quotation, and reading it back when they reply.
 * One sheet goes to every supplier; each writes their company name at the top. The layout copies
 * VIOCHEM's own quotation sheet: the company name, the request's details in a bordered block, the notes
 * to suppliers, then a table of #, CAS number, product, quantity, price and comments. Everything in it
 * comes from the request and the company settings. A hidden sheet remembers which request it was made
 * for and which product each # is, so a reply can't be loaded onto the wrong one.
 */

export const COLUMNS = [
  { key: "no", title: "#", width: 6 },
  { key: "cas", title: "CAS Number", width: 22 },
  { key: "name", title: "Product name", width: 48 },
  { key: "qty", title: "QTY", width: 14 },
  { key: "unitPrice", title: "Price", width: 14 },
  { key: "notes", title: "Comments", width: 20 },
] as const;

/** Header titles carry the unit and currency, e.g. "QTY ( KG )", so a reply's columns are found by how their title starts. */
const TITLE_STARTS: Record<string, string> = { qty: "qty", unitPrice: "price", notes: "comment" };

/** The columns of sheets sent before the table was simplified, still read when a supplier replies on one. */
const OLD_COLUMNS: { key: string; title: string }[] = [
  { key: "ref", title: "Ref" },
  { key: "unitPrice", title: "Your price per unit" },
  { key: "currency", title: "Currency" },
  { key: "moq", title: "Minimum order qty" },
  { key: "leadTimeDays", title: "Lead time (days)" },
  { key: "paymentTermsDays", title: "Payment terms (days)" },
  { key: "validUntil", title: "Price valid until" },
  { key: "incoterm", title: "Incoterm" },
  { key: "notes", title: "Your notes" },
];

/** The labels above the table that a reply is read from. */
const LABEL = { supplier: "Supplier", currency: "Currency", incoterm: "Incoterms", leadTime: "Lead time (days)" } as const;

const META = "viochem";
const solid = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
/** Bright yellow on every cell the supplier fills in. */
const INPUT_FILL = solid("FFFFFF00");
/** Light orange behind the table's titles, light blue behind product names, white behind the rest of the table. */
const HEAD_FILL = solid("FFFAC090");
const NAME_FILL = solid("FF8DB4E2");
const WHITE_FILL = solid("FFFFFFFF");
const FONT = "Arial";
const HINT_FONT: Partial<ExcelJS.Font> = { name: FONT, size: 11, italic: true, color: { argb: "FF64748B" } };
const THIN: Partial<ExcelJS.Border> = { style: "thin" };
const DOUBLE: Partial<ExcelJS.Border> = { style: "double" };
const BOX: Partial<ExcelJS.Borders> = { top: THIN, left: THIN, bottom: THIN, right: THIN };
/** How wide the notes box is: columns A to K, as on VIOCHEM's own sheet. */
const NOTES_TO_COLUMN = 11;
/** The help line spans A to P. */
const HELP_TO_COLUMN = 16;

export type SheetInput = {
  rfq: { id: number; number: string; date: Date; replyBy: Date | null; neededBy: Date | null; currency: string | null; incoterm: string | null; notes: string | null };
  /** The company's full name for the top of the sheet, from the e-invoice settings. */
  company?: string | null;
  /** Only when the sheet is for one supplier; otherwise they write their name in. */
  supplier?: { id: number; name: string; currency: string } | null;
  lines: { id: number; qty: { toString(): string }; notes: string | null; item: { code: string; name: string; casNumber: string | null; unit: string } }[];
  /** Prices this supplier already sent, so a second sheet can be corrected rather than retyped. */
  quotes?: Map<number, { unitPrice?: Cell; leadTimeDays?: Cell }>;
};

/** A date as Excel keeps it: the day at midnight UTC, which Excel shows as that day whatever the computer's time zone. */
const excelDate = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/** Roughly how tall the notes box must be to show all of the notes: a line per ~150 characters of each paragraph. */
function notesHeight(text: string) {
  const lines = text.split("\n").reduce((n, p) => n + Math.max(1, Math.ceil(p.length / 150)), 0);
  return Math.max(30, lines * 14.5);
}

export async function buildSheet({ rfq, company, supplier, lines: given, quotes }: SheetInput): Promise<Buffer> {
  // Products A to Z. The hidden sheet records which line each # is, so a reply still matches.
  const lines = byName(given, (l) => l.item.name);
  const book = new ExcelJS.Workbook();
  book.creator = "VIOCHEM";
  const sheet = book.addWorksheet("Quotation");
  sheet.columns = COLUMNS.map((c) => ({ key: c.key, width: c.width }));
  const last = COLUMNS.length;

  const title = sheet.addRow([company?.trim() || "VIOCHEM"]);
  title.height = 26.4;
  title.getCell(1).font = { name: FONT, size: 14, bold: true, underline: true };
  title.getCell(1).alignment = { horizontal: "center", vertical: "middle" };
  sheet.mergeCells(1, 1, 1, 3);

  const currency = rfq.currency ?? supplier?.currency ?? null;
  const leadTime = [...(quotes?.values() ?? [])].find((q) => q.leadTimeDays != null)?.leadTimeDays ?? "";
  // Label, value, and a hint beside it when the supplier is to fill it in.
  const info: [string, Cell, string?][] = [
    ["RFQ", rfq.number],
    [LABEL.supplier, supplier?.name ?? "", supplier ? undefined : "← your company name"],
    ["Date", excelDate(rfq.date)],
    ["Please reply by", rfq.replyBy ? excelDate(rfq.replyBy) : ""],
    [LABEL.currency, currency ?? "", currency ? undefined : "← e.g. USD"],
    [LABEL.incoterm, rfq.incoterm ?? "", rfq.incoterm ? undefined : "← e.g. CIF Alexandria"],
    [LABEL.leadTime, leadTime, "← days until ready to ship"],
  ];
  for (const [label, value, hint] of info) {
    const row = sheet.addRow([label, "", value]);
    sheet.mergeCells(row.number, 1, row.number, 2);
    for (const c of [1, 2, 3]) {
      const cell = row.getCell(c);
      cell.font = { name: FONT, size: 12, bold: true };
      cell.alignment = { horizontal: "center", vertical: "middle" };
      cell.border = BOX;
    }
    if (value instanceof Date) row.getCell(3).numFmt = "dd-mmm-yy";
    if (hint) {
      row.getCell(3).fill = INPUT_FILL;
      row.getCell(4).value = hint;
      row.getCell(4).font = HINT_FONT;
    }
  }

  const notesText = rfq.notes?.trim() ?? "";
  // "Notes:" large and underlined, then the request's notes.
  const notes = sheet.addRow([{ richText: [{ text: "Notes:", font: { name: FONT, size: 16, bold: true, underline: true } }, { text: notesText, font: { name: FONT, size: 11, bold: true } }] }]);
  sheet.mergeCells(notes.number, 1, notes.number, NOTES_TO_COLUMN);
  notes.height = notesHeight(notesText) + 6;
  notes.getCell(1).alignment = { horizontal: "left", vertical: "middle", wrapText: true };
  for (let c = 1; c <= NOTES_TO_COLUMN; c++) notes.getCell(c).border = BOX;

  const help = sheet.addRow(["Fill in the yellow cells: your company name, the lead time and a price for each product you can supply. Leave the price empty for any you can't, and send this file back."]);
  help.getCell(1).font = { name: FONT, size: 11, bold: true };
  help.getCell(1).fill = INPUT_FILL;
  help.getCell(1).alignment = { horizontal: "center", vertical: "top", wrapText: true };
  sheet.addRow([]);
  sheet.mergeCells(help.number, 1, help.number + 1, HELP_TO_COLUMN);
  help.height = 7.8;
  sheet.getRow(help.number + 1).height = 7.8;
  sheet.addRow([]).height = 7.8;

  // The unit and currency go in the titles when every product shares them, e.g. "QTY ( KG )" and "Price ( USD / KG )".
  const units = new Set(lines.map((l) => l.item.unit.toUpperCase()));
  const unit = units.size === 1 ? [...units][0] : null;
  const cur = currency?.toUpperCase();
  const titles: Record<string, string> = {
    qty: unit ? `QTY ( ${unit} )` : "QTY",
    unitPrice: cur && unit ? `Price ( ${cur} / ${unit} )` : cur ? `Price ( ${cur} per unit )` : unit ? `Price ( per ${unit} )` : "Price per unit",
  };
  const head = sheet.addRow(COLUMNS.map((c) => titles[c.key] ?? c.title));
  head.height = 40.8;
  for (let c = 1; c <= last; c++) {
    const cell = head.getCell(c);
    cell.font = { name: FONT, size: 14, bold: true };
    cell.fill = HEAD_FILL;
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = { top: DOUBLE, bottom: { style: "medium" }, left: c === 1 ? DOUBLE : THIN, right: c === last ? DOUBLE : THIN };
  }

  lines.forEach((l, i) => {
    const row = sheet.addRow({
      no: i + 1,
      cas: l.item.casNumber ?? "",
      name: l.notes ? `${l.item.name} (${l.notes})` : l.item.name,
      qty: Number(l.qty.toString()),
      unitPrice: quotes?.get(l.id)?.unitPrice ?? null,
      notes: null,
    });
    const end = i === lines.length - 1;
    for (let c = 1; c <= last; c++) {
      const cell = row.getCell(c);
      const key = COLUMNS[c - 1].key;
      cell.font = { name: FONT, size: 12, bold: true };
      cell.alignment = { horizontal: key === "name" ? "left" : key === "qty" ? "right" : "center", vertical: "middle" };
      cell.border = { left: c === 1 ? DOUBLE : THIN, right: c === last ? DOUBLE : THIN, bottom: end ? DOUBLE : THIN };
      if (key === "name") cell.fill = NAME_FILL;
      else if (key === "unitPrice") cell.fill = INPUT_FILL;
      else if (key !== "no" && key !== "cas") cell.fill = WHITE_FILL;
    }
    // The unit shows beside the number, but the cell stays a number.
    row.getCell("qty").numFmt = `#,##0.###" ${l.item.unit.replace(/"/g, "")}"`;
  });
  // Nothing is frozen: the details and notes above the table can be taller than the window, and frozen they would leave no room to scroll.

  const meta = book.addWorksheet(META, { state: "veryHidden" });
  meta.addRow(["rfq", rfq.id]);
  if (supplier) meta.addRow(["supplier", supplier.id]);
  meta.addRow(["number", rfq.number]);
  // The request line behind each #, in order.
  meta.addRow(["lines", lines.map((l) => l.id).join(",")]);
  return Buffer.from(await book.xlsx.writeBuffer());
}

export type ReplyRow = {
  row: number;
  lineId: number;
  unitPrice: string | null;
  currency: string | null;
  moq: string | null;
  leadTimeDays: number | null;
  paymentTermsDays: number | null;
  validUntil: Date | null;
  incoterm: string | null;
  notes: string | null;
};

export type Reply = {
  rfqId: number | null;
  supplierId: number | null;
  /** The company name the supplier wrote at the top of the sheet. */
  supplierName?: string | null;
  number: string | null;
  rows: ReplyRow[];
  errors: { row: number; message: string }[];
};

function plain(v: ExcelJS.CellValue): Cell {
  if (v == null) return null;
  if (v instanceof Date || typeof v !== "object") return v as Cell;
  if ("result" in v) return plain(v.result as ExcelJS.CellValue);
  if ("richText" in v) return v.richText.map((t) => t.text).join("");
  if ("text" in v) return String(v.text);
  return null;
}

const str = (v: Cell) => {
  if (v == null) return null;
  const s = (v instanceof Date ? v.toISOString().slice(0, 10) : String(v)).trim();
  return s || null;
};

function num(v: Cell, label: string): string | null {
  const s = str(v)?.replace(/[,\s]/g, "");
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${label} "${s}" isn't a number`);
  return s;
}

function wholeDays(v: Cell, label: string): number | null {
  const s = str(v);
  if (!s) return null;
  const n = Number(s.replace(/\s*days?$/i, ""));
  if (!Number.isInteger(n) || n < 0 || n > 730) throw new Error(`${label} "${s}" should be whole days`);
  return n;
}


const LOAD_TIMEOUT_MS = 30_000;
const TOO_LONG = "That file took too long to read. Open it in Excel, copy the table into a new sheet from VIOCHEM, and upload that.";
/** Rows after the table are skipped once this many in a row have no #, so a sheet formatted down to row 1,000,000 reads quickly. */
const BLANK_ROWS_TO_STOP = 200;

/** Read a supplier's reply. Rows without a price mean they didn't quote that product. */
export async function readReply(data: ArrayBuffer): Promise<Reply> {
  const book = new ExcelJS.Workbook();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // Some files (saved by other spreadsheet programs, or damaged) never finish loading; don't wait forever.
    const tooLong = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(TOO_LONG)), LOAD_TIMEOUT_MS);
    });
    await Promise.race([book.xlsx.load(data), tooLong]);
  } catch (e) {
    if (e instanceof Error && e.message === TOO_LONG) throw e;
    throw new Error("That file couldn't be opened. Save it from Excel as .xlsx and try again.");
  } finally {
    clearTimeout(timer);
  }
  const meta = book.getWorksheet(META);
  const metaValue = (key: string) => {
    if (!meta) return null;
    for (let r = 1; r <= meta.rowCount; r++) if (plain(meta.getRow(r).getCell(1).value) === key) return plain(meta.getRow(r).getCell(2).value);
    return null;
  };
  const id = (v: Cell) => (typeof v === "number" ? v : v != null && /^\d+$/.test(String(v)) ? Number(v) : null);
  const reply: Reply = { rfqId: id(metaValue("rfq")), supplierId: id(metaValue("supplier")), number: str(metaValue("number")), rows: [], errors: [] };

  // The sheet with the "#" header ("Ref" on older sheets); suppliers sometimes rename or reorder sheets.
  let sheet: ExcelJS.Worksheet | undefined;
  let headRow = 0;
  let old = false;
  for (const ws of book.worksheets) {
    if (ws.name === META) continue;
    for (let r = 1; r <= Math.min(ws.rowCount, 40) && !headRow; r++) {
      const first = str(plain(ws.getRow(r).getCell(1).value))?.toLowerCase();
      if (first === "#" || first === "ref") {
        sheet = ws;
        headRow = r;
        old = first === "ref";
      }
    }
    if (sheet) break;
  }
  if (!sheet) throw new Error("This isn't a VIOCHEM quotation sheet: no column titled # was found.");

  // What is filled in above the table: usually in the third column, but take the first filled cell after the label.
  const above = new Map<string, { value: Cell; row: number }>();
  for (let r = 1; r < headRow; r++) {
    const row = sheet.getRow(r);
    const label = str(plain(row.getCell(1).value))?.toLowerCase();
    if (!label) continue;
    for (let c = 2; c <= 6 && !above.has(label); c++) {
      const v = str(plain(row.getCell(c).value));
      if (v && !v.startsWith("←") && v.toLowerCase() !== label) above.set(label, { value: plain(row.getCell(c).value), row: r });
    }
  }
  const at = (label: string) => above.get(label.toLowerCase())?.value ?? null;
  reply.supplierName = str(at(LABEL.supplier));

  let leadTimeDays: number | null = null;
  try {
    leadTimeDays = wholeDays(at(LABEL.leadTime), "Lead time");
  } catch (e) {
    reply.errors.push({ row: above.get(LABEL.leadTime.toLowerCase())!.row, message: (e as Error).message });
  }
  const offer = { currency: str(at(LABEL.currency))?.toUpperCase() ?? null, incoterm: str(at(LABEL.incoterm))?.toUpperCase() ?? null, leadTimeDays };

  // Find columns by title, so a supplier moving a column doesn't break the reply.
  const columns: readonly { key: string; title: string }[] = old ? OLD_COLUMNS : COLUMNS;
  const col = new Map<string, number>();
  sheet.getRow(headRow).eachCell((cell, n) => {
    const title = str(plain(cell.value))?.toLowerCase();
    const c = columns.find((x) => x.title.toLowerCase() === title) ?? (old || !title ? undefined : columns.find((x) => TITLE_STARTS[x.key] && title.startsWith(TITLE_STARTS[x.key])));
    if (c && !col.has(c.key)) col.set(c.key, n);
  });
  if (!col.has("unitPrice")) throw new Error(`The column "${columns.find((c) => c.key === "unitPrice")!.title}" is missing from the sheet.`);
  const cell = (r: ExcelJS.Row, key: string) => (col.has(key) ? plain(r.getCell(col.get(key)!).value) : null);

  // On older sheets each row carries its request line; now # is looked up in the hidden sheet.
  const lineIds = String(metaValue("lines") ?? "").split(",").map(Number).filter((n) => n > 0);
  if (!old && !lineIds.length) throw new Error("This isn't a VIOCHEM quotation sheet: its hidden part is missing. Send the supplier a new sheet.");

  for (let n = headRow + 1, blank = 0; n <= sheet.rowCount && blank < BLANK_ROWS_TO_STOP; n++) {
    const r = sheet.getRow(n);
    const no = id(cell(r, old ? "ref" : "no"));
    if (no === null) {
      blank++;
      continue;
    }
    blank = 0;
    try {
      const lineId = old ? no : lineIds[no - 1];
      if (!lineId) throw new Error(`There is no product #${no} on this request`);
      reply.rows.push({
        row: n,
        lineId,
        unitPrice: num(cell(r, "unitPrice"), "Price"),
        currency: str(cell(r, "currency"))?.toUpperCase() ?? offer.currency,
        moq: num(cell(r, "moq"), "Minimum order qty"),
        leadTimeDays: wholeDays(cell(r, "leadTimeDays"), "Lead time") ?? offer.leadTimeDays,
        paymentTermsDays: wholeDays(cell(r, "paymentTermsDays"), "Payment terms"),
        validUntil: readDate(cell(r, "validUntil")),
        incoterm: str(cell(r, "incoterm"))?.toUpperCase() ?? offer.incoterm,
        notes: str(cell(r, "notes")),
      });
    } catch (e) {
      reply.errors.push({ row: n, message: (e as Error).message });
    }
  }
  return reply;
}
