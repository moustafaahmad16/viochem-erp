-- AlterTable
ALTER TABLE "ShipmentCharge" ADD COLUMN     "currency" TEXT NOT NULL DEFAULT 'EGP',
ADD COLUMN     "amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "fxRate" DECIMAL(14,6) NOT NULL DEFAULT 1,
ADD COLUMN     "estimated" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "estimateEgp" DECIMAL(14,2),
ADD COLUMN     "estimatedOn" DATE,
ADD COLUMN     "paidFxRate" DECIMAL(14,6);

-- Every charge so far was in EGP.
UPDATE "ShipmentCharge" SET "amount" = "amountEgp";

-- CreateTable
CREATE TABLE "ShipmentCostAdjustment" (
    "id" SERIAL NOT NULL,
    "shipmentId" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "memo" TEXT NOT NULL,
    "stockEgp" DECIMAL(14,2) NOT NULL,
    "cogsEgp" DECIMAL(14,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShipmentCostAdjustment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ShipmentCostAdjustment_shipmentId_idx" ON "ShipmentCostAdjustment"("shipmentId");

-- AddForeignKey
ALTER TABLE "ShipmentCostAdjustment" ADD CONSTRAINT "ShipmentCostAdjustment_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Estimated import costs waiting for their invoice.
INSERT INTO "LedgerAccount" ("code", "name", "section", "system") VALUES
  ('2130', 'Import costs owed, invoice not yet received', 'CURRENT_LIABILITIES', true)
ON CONFLICT ("code") DO NOTHING;
