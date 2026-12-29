-- A customer can be linked to the supplier record of the same company, and what one owes can be set
-- against what the other is owed, by hand.
-- CreateTable
CREATE TABLE "Offset" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "number" TEXT NOT NULL,
    "date" DATETIME NOT NULL,
    "customerId" INTEGER NOT NULL,
    "supplierId" INTEGER NOT NULL,
    "amountEgp" DECIMAL NOT NULL,
    "currency" TEXT NOT NULL,
    "amount" DECIMAL NOT NULL,
    "fxRate" DECIMAL NOT NULL DEFAULT 1,
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Offset_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Offset_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- Added in place: rebuilding Customer would empty every table that points at it.
ALTER TABLE "Customer" ADD COLUMN "supplierId" INTEGER REFERENCES "Supplier" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateIndex
CREATE UNIQUE INDEX "Customer_supplierId_key" ON "Customer"("supplierId");

-- CreateIndex
CREATE UNIQUE INDEX "Offset_number_key" ON "Offset"("number");

-- CreateIndex
CREATE INDEX "Offset_customerId_idx" ON "Offset"("customerId");

-- CreateIndex
CREATE INDEX "Offset_supplierId_idx" ON "Offset"("supplierId");

