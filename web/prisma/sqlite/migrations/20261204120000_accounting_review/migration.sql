-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN "invoiceDate" DATETIME;

-- CreateTable
CREATE TABLE "BooksSettings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT DEFAULT 1,
    "closedThrough" DATETIME,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "FxRevaluation" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "date" DATETIME NOT NULL,
    "currency" TEXT NOT NULL,
    "rate" DECIMAL NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "FixedAsset" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "number" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "acquiredOn" DATETIME NOT NULL,
    "cost" DECIMAL NOT NULL,
    "vat" DECIMAL NOT NULL DEFAULT 0,
    "accountId" INTEGER,
    "lifeMonths" INTEGER NOT NULL,
    "salvage" DECIMAL NOT NULL DEFAULT 0,
    "disposedOn" DATETIME,
    "disposalProceeds" DECIMAL NOT NULL DEFAULT 0,
    "disposalAccountId" INTEGER,
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FixedAsset_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "MoneyAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FixedAsset_disposalAccountId_fkey" FOREIGN KEY ("disposalAccountId") REFERENCES "MoneyAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- AlterTable
ALTER TABLE "CustomerPayment" ADD COLUMN "wht" DECIMAL NOT NULL DEFAULT 0;
ALTER TABLE "CustomerPayment" ADD COLUMN "writeOff" DECIMAL NOT NULL DEFAULT 0;
ALTER TABLE "SupplierPayment" ADD COLUMN "wht" DECIMAL NOT NULL DEFAULT 0;
ALTER TABLE "Expense" ADD COLUMN "wht" DECIMAL NOT NULL DEFAULT 0;
ALTER TABLE "Invoice" ADD COLUMN "whtAtPosting" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE UNIQUE INDEX "FxRevaluation_date_currency_key" ON "FxRevaluation"("date", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "FixedAsset_number_key" ON "FixedAsset"("number");

-- Invoices already posted with withholding booked the tax when posted; they keep doing so.
UPDATE "Invoice" SET "whtAtPosting" = true WHERE "whtRate" > 0;

-- Accounts the new documents post to.
INSERT INTO "LedgerAccount" ("code", "name", "section", "system") VALUES
  ('4910', 'Gain or loss on selling assets', 'OTHER_INCOME', false),
  ('6221', 'Customer balances written off', 'ADMIN', false)
ON CONFLICT ("code") DO NOTHING;
