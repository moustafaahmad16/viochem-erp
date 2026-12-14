-- AlterTable
ALTER TABLE "LedgerAccount" ADD COLUMN "parentId" INTEGER;

-- AddForeignKey
ALTER TABLE "LedgerAccount" ADD CONSTRAINT "LedgerAccount_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "LedgerAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Money investors put in, owed back to them: one sub-account each under this.
INSERT INTO "LedgerAccount" ("code", "name", "section", "system") VALUES
  ('2420', 'Investors', 'CURRENT_LIABILITIES', false)
ON CONFLICT ("code") DO NOTHING;
