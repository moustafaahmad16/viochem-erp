import { db, sameName } from "@/lib/db";
import { today } from "@/lib/dates";
import { parseSheet, type Cell, type KindName, type RowError } from "@/lib/import/kinds";
import { nextNumber } from "./numbering";

export type ImportResult = { errors: RowError[]; created: number; updated: number };

/** Check every row, then save all of them together, or nothing if any row has a problem. */
export async function importRows(kind: KindName, rows: Cell[][]): Promise<ImportResult> {
  const { records, errors, rowNumbers, present } = parseSheet(kind, rows);
  if (errors.length) return { errors, created: 0, updated: 0 };

  if (kind === "stock") {
    const stock = records as ReturnType<typeof parseSheet<"stock">>["records"];
    const items = await db.item.findMany({ where: { code: { in: [...new Set(stock.map((r) => r.code))] } } });
    const byCode = new Map(items.map((i) => [i.code, i.id]));
    const missing = stock.flatMap((r, i) => (byCode.has(r.code) ? [] : [{ row: rowNumbers[i], message: `No product with code ${r.code}. Import products first.` }]));
    if (missing.length) return { errors: missing, created: 0, updated: 0 };

    await db.$transaction(
      async (tx) => {
        for (const r of stock) {
          const date = r.date ?? today();
          const lot = await tx.lot.create({
            data: {
              lotNo: await nextNumber(tx, "LOT", date),
              itemId: byCode.get(r.code)!,
              receivedDate: date,
              qtyReceived: r.qty,
              qtyOnHand: r.qty,
              unitCostEgp: r.unitCostEgp,
              expiryDate: r.expiryDate,
              supplierBatchNo: r.supplierBatchNo,
            },
          });
          await tx.stockMove.create({ data: { lotId: lot.id, date, kind: "OPENING", qty: r.qty, unitCostEgp: r.unitCostEgp, note: "Opening stock (Excel)" } });
        }
      },
      { timeout: 60_000 },
    );
    return { errors: [], created: stock.length, updated: 0 };
  }

  if (kind === "products") {
    const products = records as ReturnType<typeof parseSheet<"products">>["records"];
    const unnamed = products.flatMap((r, i) => (r.name ? [] : [{ code: r.code, row: rowNumbers[i] }]));
    if (unnamed.length) {
      const known = new Set((await db.item.findMany({ where: { code: { in: unnamed.map((r) => r.code) } }, select: { code: true } })).map((i) => i.code));
      const missing = unnamed.filter((r) => !known.has(r.code)).map((r) => ({ row: r.row, message: `No product with code ${r.code}. A new product needs a name.` }));
      if (missing.length) return { errors: missing, created: 0, updated: 0 };
    }
  }

  let created = 0;
  let updated = 0;
  await db.$transaction(
    async (tx) => {
      if (kind === "products") {
        for (const r of records as ReturnType<typeof parseSheet<"products">>["records"]) {
          const exists = await tx.item.findUnique({ where: { code: r.code } });
          // A column the sheet doesn't have keeps what is saved, so a sheet of just codes and names only renames.
          const update = Object.fromEntries(Object.entries(r).filter(([key]) => present.includes(key)));
          await tx.item.upsert({ where: { code: r.code }, create: { ...r, name: r.name ?? r.code }, update });
          if (exists) updated++;
          else created++;
        }
      } else if (kind === "suppliers") {
        const known = await tx.supplier.findMany({ select: { id: true, name: true } });
        for (const r of records as ReturnType<typeof parseSheet<"suppliers">>["records"]) {
          const exists = known.find((s) => sameName(s.name, r.name));
          if (exists) await tx.supplier.update({ where: { id: exists.id }, data: r });
          else known.push(await tx.supplier.create({ data: r, select: { id: true, name: true } }));
          if (exists) updated++;
          else created++;
        }
      } else {
        const known = await tx.customer.findMany({ select: { id: true, name: true } });
        for (const r of records as ReturnType<typeof parseSheet<"customers">>["records"]) {
          const exists = known.find((c) => sameName(c.name, r.name));
          if (exists) await tx.customer.update({ where: { id: exists.id }, data: r });
          else known.push(await tx.customer.create({ data: r, select: { id: true, name: true } }));
          if (exists) updated++;
          else created++;
        }
      }
    },
    { timeout: 60_000 },
  );
  return { errors: [], created, updated };
}
