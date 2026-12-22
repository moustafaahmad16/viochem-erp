import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { activityHref, activityRef, recordActivity } from "@/lib/services/activity";
import { refusal } from "@/lib/services/sql-console";
import { translator } from "@/i18n/core";

const user = { id: 7, name: "Nour" };

describe("the activity log", () => {
  it("notes who did what, with the record's number looked up", async () => {
    const c = await db.customer.create({ data: { name: "Activity Co" } });
    const inv = await db.invoice.create({ data: { number: "ACT-0001", customerId: c.id, date: new Date("2026-12-01") } });
    await recordActivity(user, { action: "Posted invoice", kind: "invoice", id: inv.id });
    const row = await db.activityLog.findFirstOrThrow({ orderBy: { id: "desc" } });
    expect(row).toMatchObject({ userId: 7, userName: "Nour", action: "Posted invoice", kind: "invoice", recordId: inv.id, ref: "ACT-0001", detail: null });
    expect(activityHref(row)).toBe(`/invoices/${inv.id}`);
  });

  it("keeps the number of a deleted record, and doesn't link to it", async () => {
    const c = await db.customer.create({ data: { name: "Gone Co" } });
    const ref = await activityRef("customer", c.id);
    await db.customer.delete({ where: { id: c.id } });
    await recordActivity(user, { action: "Deleted customer", kind: "customer", id: c.id, ref });
    const row = await db.activityLog.findFirstOrThrow({ orderBy: { id: "desc" } });
    expect(row.ref).toBe("Gone Co");
    expect(activityHref(row)).toBeNull();
  });

  it("writes System when nobody is signed in, and never throws", async () => {
    await recordActivity(null, { action: "Cleared all data", kind: "data" });
    expect((await db.activityLog.findFirstOrThrow({ orderBy: { id: "desc" } })).userName).toBe("System");
    // A record that isn't there has no number, but the line is still written.
    await expect(recordActivity(user, { action: "Edited product", kind: "product", id: 999_999 })).resolves.toBeUndefined();
    expect((await db.activityLog.findFirstOrThrow({ orderBy: { id: "desc" } })).ref).toBeNull();
  });

  it("can't be changed from the SQL screen, only read", () => {
    expect(refusal(`DELETE FROM "ActivityLog"`)).not.toBeNull();
    expect(refusal(`UPDATE "ActivityLog" SET "userName" = 'x'`)).not.toBeNull();
    expect(refusal(`SELECT * FROM "ActivityLog"`)).toBeNull();
  });

  it("reads in Arabic", () => {
    const t = translator("ar");
    expect(t("Posted invoice")).toBe("رحّل الفاتورة");
    expect(t.message("Based on quotation QUO-2026-0004")).toBe("من عرض السعر QUO-2026-0004");
  });
});

describe("details of the activity log in Arabic", () => {
  it("translates each kind of detail", () => {
    const t = translator("ar");
    expect(t.message("Based on delivery note DN-2026-0001")).toBe("من إذن التسليم DN-2026-0001");
    expect(t.message("Based on purchase order PO-2026-0001")).toBe("من أمر الشراء PO-2026-0001");
    expect(t.message("Based on customer request REQ-2026-0001")).toBe("من طلب العميل REQ-2026-0001");
    expect(t.message("Against invoice INV-2026-0001")).toBe("على الفاتورة INV-2026-0001");
    expect(t.message("Counted 12.5: broken drum")).toBe("الجرد 12.5: broken drum");
  });
});
