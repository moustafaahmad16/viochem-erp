-- VAT is always 14% on taxed documents and 0 on non-taxed ones. Put right the drafts and open
-- quotations that still carry another rate, such as a non-taxed draft switched to taxed.
-- Posted invoices and credit notes keep the VAT they were issued with.
UPDATE "Invoice" SET "vatRate" = 14 WHERE "kind" = 'TAXED' AND "status" = 'DRAFT' AND "vatRate" <> 14;
UPDATE "Invoice" SET "vatRate" = 0 WHERE "kind" = 'NON_TAXED' AND "status" = 'DRAFT' AND "vatRate" <> 0;
UPDATE "Quote" SET "vatRate" = 14 WHERE "kind" = 'TAXED' AND "status" IN ('OPEN', 'CONFIRMED') AND "vatRate" <> 14;
UPDATE "Quote" SET "vatRate" = 0 WHERE "kind" = 'NON_TAXED' AND "status" IN ('OPEN', 'CONFIRMED') AND "vatRate" <> 0;
