-- How the supplier is paid for a shipment: in advance or on credit. Asked for on every new shipment;
-- shipments made before this keep it empty and their due date works as before.
CREATE TYPE "ShipmentPaymentTerms" AS ENUM ('ADVANCE', 'CREDIT');

ALTER TABLE "Shipment" ADD COLUMN "paymentTerms" "ShipmentPaymentTerms";
