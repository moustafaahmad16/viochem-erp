-- How the supplier is paid for a shipment: in advance or on credit. Asked for on every new shipment;
-- shipments made before this keep it empty and their due date works as before.
ALTER TABLE "Shipment" ADD COLUMN "paymentTerms" TEXT;
