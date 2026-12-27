-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ShipmentCharge" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "shipmentId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "description" TEXT,
    "amountEgp" DECIMAL NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "amount" DECIMAL NOT NULL DEFAULT 0,
    "fxRate" DECIMAL NOT NULL DEFAULT 1,
    "estimated" BOOLEAN NOT NULL DEFAULT false,
    "estimateEgp" DECIMAL,
    "estimatedOn" DATETIME,
    "paidFxRate" DECIMAL,
    "date" DATETIME,
    "accountId" INTEGER,
    "advanceAccountId" INTEGER,
    CONSTRAINT "ShipmentCharge_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ShipmentCharge_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "MoneyAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ShipmentCharge_advanceAccountId_fkey" FOREIGN KEY ("advanceAccountId") REFERENCES "LedgerAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_ShipmentCharge" ("accountId", "amount", "amountEgp", "currency", "date", "description", "estimateEgp", "estimated", "estimatedOn", "fxRate", "id", "kind", "paidFxRate", "shipmentId") SELECT "accountId", "amount", "amountEgp", "currency", "date", "description", "estimateEgp", "estimated", "estimatedOn", "fxRate", "id", "kind", "paidFxRate", "shipmentId" FROM "ShipmentCharge";
DROP TABLE "ShipmentCharge";
ALTER TABLE "new_ShipmentCharge" RENAME TO "ShipmentCharge";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

