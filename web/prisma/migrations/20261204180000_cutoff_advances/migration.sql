-- AlterTable
ALTER TABLE "DeliveryNoteLine" ADD COLUMN "unitCost" DECIMAL(14,4);

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN "ledgerAccountId" INTEGER;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_ledgerAccountId_fkey" FOREIGN KEY ("ledgerAccountId") REFERENCES "LedgerAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Delivery notes already made: the average cost of the stock on hand now.
UPDATE "DeliveryNoteLine" SET "unitCost" = (
  SELECT SUM("qtyOnHand" * "unitCostEgp") / NULLIF(SUM("qtyOnHand"), 0) FROM "Lot"
  WHERE "Lot"."itemId" = "DeliveryNoteLine"."itemId" AND "qtyOnHand" > 0
);

-- Expenses already recorded: the expense account with the category's name.
UPDATE "Expense" SET "ledgerAccountId" = (
  SELECT "id" FROM "LedgerAccount"
  WHERE LOWER(TRIM("LedgerAccount"."name")) = LOWER(TRIM("Expense"."category"))
    AND "LedgerAccount"."section" IN ('SELLING', 'ADMIN', 'FINANCE')
  ORDER BY "code" LIMIT 1
);

-- Accounts the new entries post to.
INSERT INTO "LedgerAccount" ("code", "name", "section", "system") VALUES
  ('1240', 'Goods delivered, not yet invoiced', 'CURRENT_ASSETS', true),
  ('2150', 'Customer advances', 'CURRENT_LIABILITIES', true)
ON CONFLICT ("code") DO NOTHING;
