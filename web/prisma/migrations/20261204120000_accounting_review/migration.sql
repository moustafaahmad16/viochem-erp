-- AlterTable
ALTER TABLE "CustomerPayment" ADD COLUMN     "wht" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "writeOff" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "wht" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "whtAtPosting" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "invoiceDate" DATE;

-- AlterTable
ALTER TABLE "SupplierPayment" ADD COLUMN     "wht" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "BooksSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "closedThrough" DATE,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BooksSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FxRevaluation" (
    "id" SERIAL NOT NULL,
    "date" DATE NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL(14,6) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FxRevaluation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FixedAsset" (
    "id" SERIAL NOT NULL,
    "number" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "acquiredOn" DATE NOT NULL,
    "cost" DECIMAL(14,2) NOT NULL,
    "vat" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "accountId" INTEGER,
    "lifeMonths" INTEGER NOT NULL,
    "salvage" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "disposedOn" DATE,
    "disposalProceeds" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "disposalAccountId" INTEGER,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FixedAsset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FxRevaluation_date_currency_key" ON "FxRevaluation"("date", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "FixedAsset_number_key" ON "FixedAsset"("number");

-- AddForeignKey
ALTER TABLE "FixedAsset" ADD CONSTRAINT "FixedAsset_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "MoneyAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FixedAsset" ADD CONSTRAINT "FixedAsset_disposalAccountId_fkey" FOREIGN KEY ("disposalAccountId") REFERENCES "MoneyAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Invoices already posted with withholding booked the tax when posted; they keep doing so.
UPDATE "Invoice" SET "whtAtPosting" = true WHERE "whtRate" > 0;

-- Accounts the new documents post to.
INSERT INTO "LedgerAccount" ("code", "name", "section", "system") VALUES
  ('4910', 'Gain or loss on selling assets', 'OTHER_INCOME', false),
  ('6221', 'Customer balances written off', 'ADMIN', false)
ON CONFLICT ("code") DO NOTHING;
