-- A fixed asset can start depreciating after the month it was bought, and can point at the journal
-- line that already booked its purchase, so adding it to the register doesn't book it a second time.
ALTER TABLE "FixedAsset" ADD COLUMN "depreciateFrom" DATE;
ALTER TABLE "FixedAsset" ADD COLUMN "journalLineId" INTEGER;
ALTER TABLE "FixedAsset" ADD CONSTRAINT "FixedAsset_journalLineId_fkey" FOREIGN KEY ("journalLineId") REFERENCES "JournalLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
