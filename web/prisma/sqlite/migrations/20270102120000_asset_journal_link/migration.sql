-- A fixed asset can start depreciating after the month it was bought, and can point at the journal
-- line that already booked its purchase, so adding it to the register doesn't book it a second time.
ALTER TABLE "FixedAsset" ADD COLUMN "depreciateFrom" DATETIME;
ALTER TABLE "FixedAsset" ADD COLUMN "journalLineId" INTEGER REFERENCES "JournalLine" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
