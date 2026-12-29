-- A local purchase: goods bought in Egypt, in EGP, with VAT on the supplier's invoice.
-- Every shipment made before this is an import.
ALTER TABLE "Shipment" ADD COLUMN "local" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Shipment" ADD COLUMN "vatRate" DECIMAL(5,2) NOT NULL DEFAULT 0;
