-- AlterTable
ALTER TABLE "ShipmentCharge" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'EGP';
ALTER TABLE "ShipmentCharge" ADD COLUMN "amount" DECIMAL NOT NULL DEFAULT 0;
ALTER TABLE "ShipmentCharge" ADD COLUMN "fxRate" DECIMAL NOT NULL DEFAULT 1;
ALTER TABLE "ShipmentCharge" ADD COLUMN "estimated" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ShipmentCharge" ADD COLUMN "estimateEgp" DECIMAL;
ALTER TABLE "ShipmentCharge" ADD COLUMN "estimatedOn" DATETIME;
ALTER TABLE "ShipmentCharge" ADD COLUMN "paidFxRate" DECIMAL;

-- Every charge so far was in EGP.
UPDATE "ShipmentCharge" SET "amount" = "amountEgp";

-- CreateTable
CREATE TABLE "ShipmentCostAdjustment" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "shipmentId" INTEGER NOT NULL,
    "date" DATETIME NOT NULL,
    "memo" TEXT NOT NULL,
    "stockEgp" DECIMAL NOT NULL,
    "cogsEgp" DECIMAL NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ShipmentCostAdjustment_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "ShipmentCostAdjustment_shipmentId_idx" ON "ShipmentCostAdjustment"("shipmentId");

-- Estimated import costs waiting for their invoice.
INSERT INTO "LedgerAccount" ("code", "name", "section", "system") VALUES
  ('2130', 'Import costs owed, invoice not yet received', 'CURRENT_LIABILITIES', true)
ON CONFLICT ("code") DO NOTHING;
