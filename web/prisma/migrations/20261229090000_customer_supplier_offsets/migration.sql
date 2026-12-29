-- A customer can be linked to the supplier record of the same company, and what one owes can be set
-- against what the other is owed, by hand.
ALTER TABLE "Customer" ADD COLUMN "supplierId" INTEGER;
CREATE UNIQUE INDEX "Customer_supplierId_key" ON "Customer"("supplierId");
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "Offset" (
    "id" SERIAL NOT NULL,
    "number" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "customerId" INTEGER NOT NULL,
    "supplierId" INTEGER NOT NULL,
    "amountEgp" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "fxRate" DECIMAL(14,6) NOT NULL DEFAULT 1,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Offset_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Offset_number_key" ON "Offset"("number");
CREATE INDEX "Offset_customerId_idx" ON "Offset"("customerId");
CREATE INDEX "Offset_supplierId_idx" ON "Offset"("supplierId");
ALTER TABLE "Offset" ADD CONSTRAINT "Offset_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Offset" ADD CONSTRAINT "Offset_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
