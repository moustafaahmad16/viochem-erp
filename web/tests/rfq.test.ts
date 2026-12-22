import Decimal from "decimal.js";
import ExcelJS from "exceljs";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseInputDate } from "@/lib/dates";
import { buildConfirmSheet, confirmRows, lastCosts, totalsByCurrency } from "@/lib/rfq/confirm-sheet";
import { translator } from "@/i18n/core";
import { buildSheet, readReply } from "@/lib/rfq/sheet";
import { receiveShipment } from "@/lib/services/inventory";
import { addRfqLine, analyseRfq, createRfq, dayMonthSwapped, inviteSupplier, loadReply, orderPlan, orderSuggested, saveLines, totalQuantities, saveQuote, setRate } from "@/lib/services/rfq";

// Dates in 2037 keep these document numbers apart from the other test files.
const d = (s: string) => parseInputDate(s)!;
const n = (v: { toString(): string } | null | undefined) => (v == null ? null : Number(v.toString()));

let itemA: number, itemB: number, s1: number, s2: number, s3: number, rfqId: number, lineA: number, lineB: number;

/** A received shipment, so the supplier has a track record: landed-cost markup and lateness. */
async function history(supplierId: number, ref: string, charges: number, eta: string, arrival: string) {
  const s = await db.shipment.create({
    data: {
      ref, supplierId, currency: "USD", fxRate: 50, orderDate: d("2036-12-01"), eta: d(eta),
      lines: { create: [{ itemId: itemA, qty: 10, unitPrice: 10 }] },
      charges: charges ? { create: [{ kind: "FREIGHT", amountEgp: charges }] } : undefined,
    },
  });
  await receiveShipment(s.id, d(arrival));
}

beforeAll(async () => {
  itemA = (await db.item.create({ data: { code: "RFQ-A", name: "RFQ Linalool" } })).id;
  itemB = (await db.item.create({ data: { code: "RFQ-B", name: "RFQ Vanillin" } })).id;
  s1 = (await db.supplier.create({ data: { name: "RFQ Supplier One", currency: "USD" } })).id;
  s2 = (await db.supplier.create({ data: { name: "RFQ Supplier Two", currency: "CHF" } })).id;
  s3 = (await db.supplier.create({ data: { name: "RFQ Supplier Three", currency: "USD" } })).id;
  await history(s1, "RFQ-T-SHP-1", 500, "2037-01-10", "2037-01-15"); // 10% on top, 5 days late
  await history(s3, "RFQ-T-SHP-3", 0, "2037-01-10", "2037-01-10"); // nothing on top, on time

  const rfq = await createRfq({ date: d("2037-02-01"), replyBy: d("2037-02-10"), neededBy: d("2037-04-01"), notes: "CIF Alexandria", lines: [{ itemId: itemA, qty: 100 }] });
  rfqId = rfq.id;
  lineA = (await db.rfqLine.findFirstOrThrow({ where: { rfqId } })).id;
  lineB = (await addRfqLine(rfqId, { itemId: itemB, qty: 50, notes: null })).id;
  for (const s of [s1, s2, s3]) await inviteSupplier(rfqId, s);
  await setRate(rfqId, "USD", 50);
});

describe("supplier sheet", () => {
  it("goes out the same to everyone and comes back with prices, matched by the name written on it", async () => {
    await db.rfq.update({ where: { id: rfqId }, data: { incoterm: "CIF Alexandria" } });
    const rfq = await db.rfq.findUniqueOrThrow({ where: { id: rfqId }, include: { lines: { include: { item: true }, orderBy: { id: "asc" } } } });
    const file = await buildSheet({ rfq, company: "Viochem Test Company", lines: rfq.lines });

    // #, CAS Number, Product name, quantity, price and comments in the table; the rest is above it.
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(file as unknown as ArrayBuffer);
    const sheet = book.getWorksheet("Quotation")!;
    let head = 0;
    const above = new Map<string, ExcelJS.Row>();
    sheet.eachRow((row, i) => {
      if (row.getCell(1).value === "#") head = i;
      else if (!head) above.set(String(row.getCell(1).value), row);
    });
    expect([1, 2, 3, 4, 5, 6, 7].map((c) => sheet.getRow(head).getCell(c).value)).toEqual(["#", "CAS Number", "Product name", "QTY ( KG )", "Price ( per KG )", "Comments", null]);
    expect([above.get("Incoterms")!.getCell(3).value, above.get("Currency")!.getCell(3).value]).toEqual(["CIF Alexandria", ""]);
    // Everything above the table comes from the request and the company settings.
    expect(sheet.getRow(1).getCell(1).value).toBe("Viochem Test Company");
    // Nothing frozen, so the sheet scrolls however tall the notes above the table are.
    expect((sheet.views ?? []).some((v) => v.state === "frozen")).toBe(false);
    expect([above.get("RFQ")!.getCell(3).value, above.get("Date")!.getCell(3).value, above.get("Please reply by")!.getCell(3).value]).toEqual([rfq.number, d("2037-02-01"), d("2037-02-10")]);
    const notesCell = [...above.values()].map((r) => r.getCell(1).value).find((v) => typeof v === "object" && v !== null && "richText" in v) as ExcelJS.CellRichTextValue;
    expect(notesCell.richText.map((t) => t.text).join("")).toBe("Notes:CIF Alexandria");
    const withCurrency = new ExcelJS.Workbook();
    await withCurrency.xlsx.load((await buildSheet({ rfq: { ...rfq, currency: "USD" }, lines: rfq.lines })) as unknown as ArrayBuffer);
    expect(withCurrency.getWorksheet("Quotation")!.getRow(head).getCell(5).value).toBe("Price ( USD / KG )");
    const a = sheet.getRow(head + 1);
    const b = sheet.getRow(head + 2);
    expect([a.getCell(1).value, a.getCell(3).value, a.getCell(4).value, a.getCell(4).numFmt, b.getCell(1).value]).toEqual([1, "RFQ Linalool", 100, '#,##0.###" kg"', 2]);

    // The supplier fills in the yellow cells.
    above.get("Supplier")!.getCell(3).value = " rfq supplier ONE ";
    above.get("Currency")!.getCell(3).value = "usd";
    above.get("Lead time (days)")!.getCell(3).value = "30 days";
    a.getCell(5).value = 10;
    b.getCell(5).value = "5";
    b.getCell(6).value = "Steel drums only";
    const reply = await readReply((await book.xlsx.writeBuffer()) as ArrayBuffer);

    expect([reply.rfqId, reply.supplierId, reply.supplierName, reply.errors]).toEqual([rfqId, null, "rfq supplier ONE", []]);
    expect(reply.rows.map((r) => [r.lineId, r.unitPrice, r.currency, r.leadTimeDays, r.incoterm, r.notes])).toEqual([
      [lineA, "10", "USD", 30, "CIF ALEXANDRIA", null],
      [lineB, "5", "USD", 30, "CIF ALEXANDRIA", "Steel drums only"],
    ]);
    expect(await loadReply(rfqId, null, reply)).toEqual({ supplier: "RFQ Supplier One", priced: 2, swapped: [] });
    const q = await db.rfqQuote.findUniqueOrThrow({ where: { rfqLineId_supplierId: { rfqLineId: lineA, supplierId: s1 } } });
    expect([n(q.unitPrice), q.currency, q.leadTimeDays, q.incoterm]).toEqual([10, "USD", 30, "CIF ALEXANDRIA"]);
    // Terms the new sheet no longer asks for are typed in by hand.
    await saveQuote(rfqId, { lineId: lineA, supplierId: s1, currency: "USD", unitPrice: 10, leadTimeDays: 30, paymentTermsDays: 60, validUntil: d("2037-03-31"), incoterm: "CIF" });
    await saveQuote(rfqId, { lineId: lineB, supplierId: s1, currency: "USD", unitPrice: 5, moq: 80 });
  });

  it("still reads a reply on a sheet sent before the table was simplified", async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("Quotation");
    sheet.addRow(["Supplier", "", "Old Format Trading"]);
    sheet.addRow(["Ref", "Code", "Product", "CAS", "Quantity", "Unit", "Your price per unit", "Currency", "Minimum order qty", "Lead time (days)"]);
    sheet.addRow([lineA, "RFQ-A", "RFQ Linalool", "", 100, "kg", 12, "eur", 50, 45]);
    book.addWorksheet("viochem", { state: "veryHidden" }).addRow(["rfq", rfqId]);
    const reply = await readReply((await book.xlsx.writeBuffer()) as ArrayBuffer);
    expect([reply.supplierName, reply.errors]).toEqual(["Old Format Trading", []]);
    expect(reply.rows.map((r) => [r.lineId, r.unitPrice, r.currency, r.moq, r.leadTimeDays])).toEqual([[lineA, "12", "EUR", "50", 45]]);
  });

  it("points out a # that isn't on the request and a lead time that isn't days", async () => {
    const rfq = await db.rfq.findUniqueOrThrow({ where: { id: rfqId }, include: { lines: { include: { item: true }, orderBy: { id: "asc" } } } });
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await buildSheet({ rfq, lines: rfq.lines })) as unknown as ArrayBuffer);
    const sheet = book.getWorksheet("Quotation")!;
    let lead = 0;
    sheet.eachRow((row, i) => {
      if (row.getCell(1).value === "Lead time (days)") lead = i;
    });
    sheet.getRow(lead).getCell(3).value = "soon";
    sheet.addRow([9, "", "Something else", 1, 3]);
    const reply = await readReply((await book.xlsx.writeBuffer()) as ArrayBuffer);
    expect(reply.errors).toEqual([
      { row: lead, message: 'Lead time "soon" should be whole days' },
      { row: sheet.rowCount, message: "There is no product #9 on this request" },
    ]);
  });

  it("ignores stray cells far below the table", async () => {
    const rfq = await db.rfq.findUniqueOrThrow({ where: { id: rfqId }, include: { lines: { include: { item: true }, orderBy: { id: "asc" } } } });
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await buildSheet({ rfq, lines: rfq.lines })) as unknown as ArrayBuffer);
    const sheet = book.getWorksheet("Quotation")!;
    let head = 0;
    sheet.eachRow((row, i) => {
      if (row.getCell(1).value === "#") head = i;
    });
    sheet.getRow(head + 1).getCell(5).value = 11;
    sheet.getRow(200_000).getCell(5).value = " "; // a stray space far down, as Excel files sometimes carry
    const reply = await readReply((await book.xlsx.writeBuffer()) as ArrayBuffer);
    expect(reply.errors).toEqual([]);
    expect(reply.rows.filter((r) => r.unitPrice).map((r) => r.unitPrice)).toEqual(["11"]);
  });

  it("adds a supplier it doesn't know yet, in the currency they quoted", async () => {
    const reply = { rfqId, supplierId: null, supplierName: "RFQ Brand New Trading", number: null, errors: [], rows: [{ row: 12, lineId: lineA, unitPrice: "99", currency: "GBP", moq: null, leadTimeDays: null, paymentTermsDays: null, validUntil: null, incoterm: null, notes: null }] };
    expect(await loadReply(rfqId, null, reply)).toEqual({ supplier: "RFQ Brand New Trading", priced: 1, swapped: [] });
    const created = await db.supplier.findUniqueOrThrow({ where: { name: "RFQ Brand New Trading" } });
    expect(created.currency).toBe("GBP");
    await expect(loadReply(rfqId, null, { ...reply, supplierName: null })).rejects.toThrow("The supplier's name isn't on the sheet. Choose who sent it.");
    // Not part of the comparison below.
    await db.rfqQuote.deleteMany({ where: { supplierId: created.id } });
  });

  it("refuses a sheet made for another request", async () => {
    const other = await createRfq({ date: d("2037-02-02"), replyBy: null, neededBy: null, notes: null });
    await expect(loadReply(other.id, s1, { rfqId, supplierId: s1, number: "RFQ-2037-0001", rows: [], errors: [] })).rejects.toThrow("This sheet is for RFQ-2037-0001, not this one.");
  });
});

describe("comparison", () => {
  beforeAll(async () => {
    // Cheaper landed, but slow: it would arrive after the date needed and gives no credit.
    await saveQuote(rfqId, { lineId: lineA, supplierId: s3, currency: "USD", unitPrice: 10.2, leadTimeDays: 90 });
    await saveQuote(rfqId, { lineId: lineB, supplierId: s3, currency: "USD", unitPrice: 1, validUntil: d("2020-01-01") });
    await saveQuote(rfqId, { lineId: lineB, supplierId: s2, currency: "CHF", unitPrice: 20, leadTimeDays: 20 });
  });

  it("counts landed costs, credit and timing, not just the price", async () => {
    const a = await analyseRfq(rfqId);
    const line = a.lines.find((l) => l.lineId === lineA)!;
    const [first, second] = line.options;
    expect([first.supplierId, second.supplierId]).toEqual([s1, s3]);

    // One: 10 USD × 50 × 1.10 landed = 550; 55,000 for 100, less 60 days credit at 25% a year (2,260.27), plus 1% for running 5 days late.
    expect([n(first.landedUnit), n(first.spend)]).toEqual([550, 55000]);
    expect(n(first.score)).toBeCloseTo((55000 - (55000 * 60 * 0.25) / 365 + 550) / 100, 6);
    expect(first.flags.map((f) => f.kind).sort()).toEqual(["credit", "slow"]);
    // Three: 510 landed, but arriving 2 May after the 1 April need adds 10%.
    expect([n(second.landedUnit), n(second.score)]).toEqual([510, 561]);
    expect(second.flags.map((f) => f.kind)).toEqual(["late"]);
    expect(line.best?.supplierId).toBe(s1);
  });

  it("leaves out expired prices and currencies without a rate, and buys at least the minimum", async () => {
    let b = (await analyseRfq(rfqId)).lines.find((l) => l.lineId === lineB)!;
    const bySupplier = (id: number) => b.options.find((o) => o.supplierId === id)!;
    expect(bySupplier(s3).usable).toBe(false);
    expect(bySupplier(s3).flags.map((f) => f.kind)).toContain("expired");
    expect(bySupplier(s2).flags.map((f) => f.kind)).toContain("noRate");
    expect([n(bySupplier(s1).buyQty), bySupplier(s1).flags.map((f) => f.kind)]).toEqual([80, ["moq", "slow"]]);
    expect(b.best?.supplierId).toBe(s1);

    await setRate(rfqId, "CHF", 55);
    b = (await analyseRfq(rfqId)).lines.find((l) => l.lineId === lineB)!;
    expect(b.options.find((o) => o.supplierId === s2)!.usable).toBe(true);
  });

  it("compares the split with buying everything from one supplier", async () => {
    const a = await analyseRfq(rfqId);
    expect(a.suggestedSuppliers).toBe(1);
    expect(a.singles[0]).toMatchObject({ supplierId: s1 });
    expect(n(a.singles[0].extra)).toBe(0);
    expect(a.singles.some((s) => s.supplierId === s3)).toBe(false); // its B price expired
  });
});

describe("expired prices", () => {
  it("still suggests the cheapest when every price has expired, flagged to confirm", async () => {
    const rfq = await createRfq({ date: d("2037-03-01"), replyBy: null, neededBy: null, notes: null, lines: [{ itemId: itemB, qty: 10 }] });
    const line = (await db.rfqLine.findFirstOrThrow({ where: { rfqId: rfq.id } })).id;
    for (const s of [s1, s3]) await inviteSupplier(rfq.id, s);
    await setRate(rfq.id, "USD", 50);
    await saveQuote(rfq.id, { lineId: line, supplierId: s1, currency: "USD", unitPrice: 2, validUntil: d("2020-01-11") });
    await saveQuote(rfq.id, { lineId: line, supplierId: s3, currency: "USD", unitPrice: 1, validUntil: d("2020-01-12") });
    const b = (await analyseRfq(rfq.id)).lines[0];
    expect(b.options.every((o) => !o.usable)).toBe(true);
    expect(b.best?.supplierId).toBe(s3);
    expect(b.best?.flags.map((f) => f.kind)).toContain("expired");
  });

  it("reads a date before the request with day and month swapped, when that makes sense", () => {
    const rfqDate = d("2026-10-01");
    expect(dayMonthSwapped(d("2026-01-11"), rfqDate)?.toISOString().slice(0, 10)).toBe("2026-11-01");
    expect(dayMonthSwapped(d("2026-01-12"), rfqDate)?.toISOString().slice(0, 10)).toBe("2026-12-01");
    expect(dayMonthSwapped(d("2026-12-01"), rfqDate)).toBeNull(); // already after the request
    expect(dayMonthSwapped(d("2026-01-20"), rfqDate)).toBeNull(); // no 20th month
    expect(dayMonthSwapped(d("2026-02-03"), rfqDate)).toBeNull(); // 2 March is still before
  });
});

describe("products", () => {
  it("saves the list as shown: changed quantities, new products, and removed ones", async () => {
    const r = await createRfq({ date: d("2037-03-01"), replyBy: null, neededBy: null, notes: null, lines: [{ itemId: itemA, qty: 10 }] });
    await saveLines(r.id, [{ itemId: itemA, qty: 15 }, { itemId: itemB, qty: 5 }]);
    let lines = await db.rfqLine.findMany({ where: { rfqId: r.id }, orderBy: { id: "asc" } });
    expect(lines.map((l) => [l.itemId, n(l.qty)])).toEqual([[itemA, 15], [itemB, 5]]);
    await saveLines(r.id, [{ itemId: itemB, qty: 7 }]);
    lines = await db.rfqLine.findMany({ where: { rfqId: r.id } });
    expect(lines.map((l) => [l.itemId, n(l.qty)])).toEqual([[itemB, 7]]);
    await expect(saveLines(r.id, [{ itemId: itemB, qty: 1 }, { itemId: itemB, qty: 2 }])).rejects.toThrow("A product is listed twice.");
  });
});

describe("A to Z", () => {
  let rfq2: number, itemC: number;
  beforeAll(async () => {
    // Opening stock, valued in pounds, with no import behind it.
    itemC = (await db.item.create({ data: { code: "RFQ-C", name: "RFQ Benzaldehyde" } })).id;
    await db.lot.create({ data: { lotNo: "RFQ-C-OPEN", itemId: itemC, receivedDate: d("2036-06-01"), qtyReceived: 5, qtyOnHand: 5, unitCostEgp: 120 } });
    // Typed in the wrong order on purpose: V, then L, then B.
    rfq2 = (await createRfq({ date: d("2037-05-01"), replyBy: null, neededBy: null, notes: null, lines: [{ itemId: itemB, qty: 30 }, { itemId: itemA, qty: 200 }, { itemId: itemC, qty: 10 }] })).id;
  });

  it("lists the products A to Z on the request and on the sheet for suppliers, and still reads replies right", async () => {
    expect((await analyseRfq(rfq2)).lines.map((l) => l.name)).toEqual(["RFQ Benzaldehyde", "RFQ Linalool", "RFQ Vanillin"]);

    const rfq = await db.rfq.findUniqueOrThrow({ where: { id: rfq2 }, include: { lines: { include: { item: true }, orderBy: { id: "asc" } } } });
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await buildSheet({ rfq, lines: rfq.lines })) as unknown as ArrayBuffer);
    const sheet = book.getWorksheet("Quotation")!;
    let head = 0;
    sheet.eachRow((row, i) => { if (row.getCell(1).value === "#") head = i; });
    expect([1, 2, 3].map((i) => sheet.getRow(head + i).getCell(3).value)).toEqual(["RFQ Benzaldehyde", "RFQ Linalool", "RFQ Vanillin"]);

    // A price typed beside Vanillin (#3) lands on the Vanillin line.
    sheet.getRow(head + 3).getCell(5).value = 7;
    const reply = await readReply((await book.xlsx.writeBuffer()) as ArrayBuffer);
    const vanillin = rfq.lines.find((l) => l.itemId === itemB)!.id;
    expect(reply.rows.filter((r) => r.unitPrice).map((r) => [r.lineId, r.unitPrice])).toEqual([[vanillin, "7"]]);
  });

  it("downloads a confirmation sheet: A to Z, the quantity, and the last cost in the currency it was bought in", async () => {
    const rfq = await db.rfq.findUniqueOrThrow({ where: { id: rfq2 }, include: { lines: { include: { item: true } } } });
    const rows = confirmRows(rfq.lines, await lastCosts(rfq.lines.map((l) => l.itemId)));
    // Linalool last came in from Supplier One at 10 USD; Benzaldehyde is opening stock at EGP 120; Vanillin was never bought.
    expect(rows.map((r) => [r.name, n(r.qty), r.cost?.currency ?? null, n(r.cost?.unitPrice), n(r.total)])).toEqual([
      ["RFQ Benzaldehyde", 10, "EGP", 120, 1200],
      ["RFQ Linalool", 200, "USD", 10, 2000],
      ["RFQ Vanillin", 30, null, null, null],
    ]);
    expect(totalsByCurrency(rows).map((x) => [x.currency, n(x.amount)])).toEqual([["USD", 2000], ["EGP", 1200]]);

    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await buildConfirmSheet(rfq, rows, translator("en"))) as unknown as ArrayBuffer);
    const sheet = book.getWorksheet("Confirmation")!;
    let head = 0;
    sheet.eachRow((row, i) => { if (row.getCell(1).value === "#") head = i; });
    expect((sheet.getRow(head).values as unknown[]).slice(1)).toEqual(["#", "Product", "CAS", "Quantity", "Currency", "Cost per unit", "Total", "Last bought"]);
    expect([1, 2, 3].map((i) => { const r = sheet.getRow(head + i); return [r.getCell(2).value, r.getCell(4).value, r.getCell(5).value, r.getCell(6).value, r.getCell(7).value]; })).toEqual([
      ["RFQ Benzaldehyde", 10, "EGP", 120, 1200],
      ["RFQ Linalool", 200, "USD", 10, 2000],
      ["RFQ Vanillin", 30, "", "Never bought", null],
    ]);
    const totals: unknown[][] = [];
    sheet.eachRow((row) => { if (String(row.getCell(2).value).startsWith("Total in")) totals.push([row.getCell(2).value, row.getCell(7).value]); });
    expect(totals).toEqual([["Total in USD", 2000], ["Total in EGP", 1200]]);

    // In Arabic the sheet reads right to left.
    const ar = new ExcelJS.Workbook();
    await ar.xlsx.load((await buildConfirmSheet(rfq, rows, translator("ar"))) as unknown as ArrayBuffer);
    expect(ar.getWorksheet("Confirmation")!.views[0].rightToLeft).toBe(true);
  });
});

describe("ordering", () => {
  it("adds up quantities by unit, with grams as kilograms", () => {
    const q = totalQuantities([{ unit: "L", qty: new Decimal(20) }, { unit: "kg", qty: new Decimal(100) }, { unit: "g", qty: new Decimal(500) }]);
    expect(q.map((x) => [x.unit, n(x.qty)])).toEqual([["kg", 100.5], ["L", 20]]);
  });

  it("shows for review the same orders that confirming makes, with each supplier's totals", async () => {
    const plan = orderPlan(await analyseRfq(rfqId));
    expect(plan.orders.map((o) => [o.supplierId, o.currency, o.lines.map((l) => [l.itemId, n(l.qty), n(l.unitPrice), n(l.amount)])])).toEqual([
      [s1, "USD", [[itemA, 100, 10, 1000], [itemB, 80, 5, 400]]],
    ]);
    expect(plan.orders[0].quantities.map((x) => [x.unit, n(x.qty)])).toEqual([["kg", 180]]);
    expect(n(plan.orders[0].amount)).toBe(1400);
    expect(plan.amounts.map((x) => [x.currency, n(x.amount)])).toEqual([["USD", 1400]]);
    expect(plan.landed?.gt(1400 * 50)).toBe(true); // the supplier's freight on top
  });

  it("chooses the suggestions and makes one purchase order per supplier", async () => {
    const orders = await orderSuggested(rfqId);
    expect(orders).toHaveLength(1);
    const po = await db.purchaseOrder.findUniqueOrThrow({ where: { id: orders[0].id }, include: { lines: { orderBy: { id: "asc" } } } });
    expect([po.supplierId, po.currency, po.expectedDate?.toISOString().slice(0, 10)]).toEqual([s1, "USD", po.date && new Date(po.date.getTime() + 30 * 86_400_000).toISOString().slice(0, 10)]);
    expect(po.lines.map((l) => [l.itemId, n(l.qty), n(l.unitPrice)])).toEqual([[itemA, 100, 10], [itemB, 80, 5]]);
    expect(po.notes).toBe("From RFQ-2037-0001. Incoterm: CIF.");
    expect((await db.rfq.findUniqueOrThrow({ where: { id: rfqId } })).status).toBe("ORDERED");
    await expect(saveQuote(rfqId, { lineId: lineA, supplierId: s2, currency: "EUR", unitPrice: 1 })).rejects.toThrow("Only open requests can be changed.");
  });
});
