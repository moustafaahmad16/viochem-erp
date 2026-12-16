import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { parseInputDate } from "@/lib/dates";
import { translator } from "@/i18n/core";
import { addOpeningStock, createInvoice, postInvoice, stockOnDateProblems } from "@/lib/services/inventory";
import { availability } from "@/lib/services/reservations";

// An invoice dated before its stock came in: the invoice used to show the stock as there, then
// refuse to post with "not enough in stock". Now both say what the stock was on the invoice's date.
const d = (s: string) => parseInputDate(s)!;
const num = (v: { toString(): string }) => Number(v.toString());

let item: number, customer: number;

beforeAll(async () => {
  item = (await db.item.create({ data: { code: "LATE-CIT", name: "Late Citral" } })).id;
  customer = (await db.customer.create({ data: { name: "Early Buyer" } })).id;
  await addOpeningStock({ itemId: item, qty: 250, unitCostEgp: 40, date: d("2026-03-10"), expiryDate: null, supplierBatchNo: null });
});

describe("stock on the invoice's date", () => {
  it("counts only stock already in on the date", async () => {
    expect(num((await availability([item], {}, d("2026-03-01"))).get(item)?.onHand ?? 0)).toBe(0);
    expect(num((await availability([item], {}, d("2026-03-10"))).get(item)!.onHand)).toBe(250);
  });

  it("says when the stock came in, before and when posting a non-taxed invoice dated earlier", async () => {
    const inv = await createInvoice(customer, d("2026-03-01"), { kind: "NON_TAXED" });
    await db.invoiceLine.create({ data: { invoiceId: inv.id, itemId: item, qty: 1, unitPrice: 100 } });
    const lines = await db.invoiceLine.findMany({ where: { invoiceId: inv.id }, include: { item: true } });

    const problems = await stockOnDateProblems(lines, d("2026-03-01"));
    const text =
      "Not enough Late Citral in stock on that date: 0 kg available. More came in after that date: 250 kg by 10 Mar 2026. Change the invoice date to that day or later to sell it.";
    expect(problems).toEqual([{ itemId: item, message: text }]);
    await expect(postInvoice(inv.id)).rejects.toThrow(text);
    expect(translator("ar").message(text)).toBe(
      "لا يوجد ما يكفي من Late Citral في المخزون في هذا التاريخ: المتاح 0 kg. ووصلت كميات بعد هذا التاريخ: 250 kg بحلول 10 Mar 2026. غيّر تاريخ الفاتورة إلى ذلك اليوم أو بعده لبيعها.",
    );

    // Dated the day it came in, it posts.
    await db.invoice.update({ where: { id: inv.id }, data: { date: d("2026-03-10") } });
    expect(await stockOnDateProblems(lines, d("2026-03-10"))).toEqual([]);
    await postInvoice(inv.id);
    expect(num((await db.lot.findFirstOrThrow({ where: { itemId: item } })).qtyOnHand)).toBe(249);
  });
});
