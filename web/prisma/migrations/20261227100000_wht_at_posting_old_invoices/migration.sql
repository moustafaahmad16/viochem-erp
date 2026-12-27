-- Invoices with withholding tax posted before 13 Dec 2026 billed the customer the full total and left
-- the tax to the payment. Book it the new way on those that no payment has recorded the tax for yet:
-- the customer owes the total less the tax, and the tax goes to 1430 on the invoice date.
-- Invoices in closed periods, and customers with tax recorded on a payment not tied to an invoice, are left alone.
UPDATE "Invoice" SET "whtAtPosting" = true
WHERE "status" = 'POSTED' AND "whtRate" > 0 AND "whtAtPosting" = false
  AND NOT EXISTS (
    SELECT 1 FROM "CustomerPayment" p
    WHERE p."wht" > 0 AND p."customerId" = "Invoice"."customerId" AND (p."invoiceId" = "Invoice"."id" OR p."invoiceId" IS NULL)
  )
  AND NOT EXISTS (SELECT 1 FROM "BooksSettings" b WHERE b."closedThrough" IS NOT NULL AND "Invoice"."date" <= b."closedThrough");
