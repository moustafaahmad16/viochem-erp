-- AlterTable
ALTER TABLE "ShipmentCharge" ADD COLUMN     "advanceAccountId" INTEGER;

-- AddForeignKey
ALTER TABLE "ShipmentCharge" ADD CONSTRAINT "ShipmentCharge_advanceAccountId_fkey" FOREIGN KEY ("advanceAccountId") REFERENCES "LedgerAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

