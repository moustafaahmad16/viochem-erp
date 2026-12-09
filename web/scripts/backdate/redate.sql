-- Change the date of documents already in the app, with everything that hangs off the date.
--
-- For what the app dates today without asking (quotations, stock counts, invoices made from a
-- quotation before their date is changed), or anything typed in with the wrong date.
-- Moving an invoice also moves its stock movements and due date; moving a shipment's arrival
-- also moves its batches; moving a credit note also moves the returned stock.
-- It refuses a change that would sell stock before it arrived or after it expired, put a credit
-- note before its invoice, or change a document the Tax Authority already has.
-- Run with run.cmd (see README.md). If anything is wrong nothing is saved.

.bail on
.headers on
.mode column
BEGIN;

-- ============ FILL IN: one row per document ============
-- what       invoice, credit-note, customer-payment (RCV-…), supplier-payment (PAY-…), expense (EXP-…),
--            journal (JV-…), transfer (its id, from check.sql), cheque (the day received or written),
--            cheque-deposited, cheque-cleared, cheque-bounced, shipment-order, shipment-arrival,
--            stock-count (a batch's count correction), quote, purchase-order, request.
-- number     The document's number (invoice 1203, RCV-2026-0004, SHP-2026-0002, CHQ-2026-0001…).
--            For stock-count: the batch (LOT-2026-0001 or the supplier's batch number).
-- new_date   Written 2026-12-03.
-- old_date   Only for stock-count: the date the count has now. Else NULL.
CREATE TEMP TABLE rows_in(what TEXT, number TEXT, new_date TEXT, old_date TEXT);
INSERT INTO rows_in VALUES
  ('quote', 'QUO-2026-0001', '2026-12-03', NULL);
-- ============ END OF FILL IN ============


-- Nothing below needs changing.

CREATE TEMP TABLE r AS
SELECT rowid AS n, lower(trim(what)) AS what, trim(number) AS number, new_date, nullif(trim(old_date), '') AS old_date,
  CAST(strftime('%s', new_date) AS INTEGER) * 1000 AS ms, CAST(strftime('%s', nullif(trim(old_date), '')) AS INTEGER) * 1000 AS old_ms
FROM rows_in;
ALTER TABLE r ADD COLUMN id INTEGER;
ALTER TABLE r ADD COLUMN was INTEGER;
UPDATE r SET (id, was) = (SELECT id, date FROM Invoice WHERE number = r.number) WHERE what = 'invoice';
UPDATE r SET (id, was) = (SELECT id, date FROM CreditNote WHERE number = r.number) WHERE what = 'credit-note';
UPDATE r SET (id, was) = (SELECT id, date FROM CustomerPayment WHERE number = r.number) WHERE what = 'customer-payment';
UPDATE r SET (id, was) = (SELECT id, date FROM SupplierPayment WHERE number = r.number) WHERE what = 'supplier-payment';
UPDATE r SET (id, was) = (SELECT id, date FROM Expense WHERE number = r.number) WHERE what = 'expense';
UPDATE r SET (id, was) = (SELECT id, date FROM JournalEntry WHERE number = r.number) WHERE what = 'journal';
UPDATE r SET (id, was) = (SELECT id, date FROM Transfer WHERE CAST(id AS TEXT) = r.number) WHERE what = 'transfer';
UPDATE r SET (id, was) = (SELECT id, date FROM Cheque WHERE number = r.number) WHERE what = 'cheque';
UPDATE r SET (id, was) = (SELECT id, depositedOn FROM Cheque WHERE number = r.number AND status = 'DEPOSITED' OR number = r.number AND status IN ('CLEARED', 'BOUNCED') AND depositedOn IS NOT NULL) WHERE what = 'cheque-deposited';
UPDATE r SET (id, was) = (SELECT id, clearedOn FROM Cheque WHERE number = r.number AND status = 'CLEARED') WHERE what = 'cheque-cleared';
UPDATE r SET (id, was) = (SELECT id, bouncedOn FROM Cheque WHERE number = r.number AND status = 'BOUNCED') WHERE what = 'cheque-bounced';
UPDATE r SET (id, was) = (SELECT id, orderDate FROM Shipment WHERE ref = r.number) WHERE what = 'shipment-order';
UPDATE r SET (id, was) = (SELECT id, arrivalDate FROM Shipment WHERE ref = r.number AND status = 'RECEIVED') WHERE what = 'shipment-arrival';
UPDATE r SET (id, was) = (SELECT id, date FROM Quote WHERE number = r.number) WHERE what = 'quote';
UPDATE r SET (id, was) = (SELECT id, date FROM PurchaseOrder WHERE number = r.number) WHERE what = 'purchase-order';
UPDATE r SET (id, was) = (SELECT id, date FROM CustomerRequest WHERE number = r.number) WHERE what = 'request';
-- A stock count is the one count correction of that batch on old_date.
UPDATE r SET (id, was) = (SELECT m.id, m.date FROM StockMove m JOIN Lot l ON l.id = m.lotId
  WHERE m.kind = 'ADJUSTMENT' AND (l.lotNo = r.number OR l.supplierBatchNo = r.number) AND m.date = r.old_ms)
WHERE what = 'stock-count' AND (SELECT count(*) FROM StockMove m JOIN Lot l ON l.id = m.lotId
  WHERE m.kind = 'ADJUSTMENT' AND (l.lotNo = r.number OR l.supplierBatchNo = r.number) AND m.date = r.old_ms) = 1;

CREATE TEMP TABLE problems(row INTEGER, problem TEXT);
INSERT INTO problems SELECT n, 'what "' || ifnull(what, '') || '" is not one of the kinds listed at the top' FROM r
  WHERE what IS NULL OR what NOT IN ('invoice', 'credit-note', 'customer-payment', 'supplier-payment', 'expense', 'journal', 'transfer', 'cheque', 'cheque-deposited', 'cheque-cleared', 'cheque-bounced', 'shipment-order', 'shipment-arrival', 'stock-count', 'quote', 'purchase-order', 'request');
INSERT INTO problems SELECT n, 'new_date "' || ifnull(new_date, '') || '" is not a date like 2026-12-03' FROM r WHERE new_date IS NULL OR date(new_date) IS NOT new_date;
INSERT INTO problems SELECT n, 'old_date "' || old_date || '" is not a date like 2026-12-03' FROM r WHERE old_date IS NOT NULL AND date(old_date) IS NOT old_date;
INSERT INTO problems SELECT n, 'stock-count needs old_date: the date the count has now' FROM r WHERE what = 'stock-count' AND old_date IS NULL;
INSERT INTO problems SELECT n, CASE what
    WHEN 'cheque-deposited' THEN 'no deposited cheque ' || number
    WHEN 'cheque-cleared' THEN 'no cleared cheque ' || number
    WHEN 'cheque-bounced' THEN 'no bounced cheque ' || number
    WHEN 'shipment-arrival' THEN 'no received shipment ' || number
    WHEN 'stock-count' THEN 'not exactly one count correction of batch ' || number || ' on ' || ifnull(old_date, '?')
    ELSE 'no ' || what || ' ' || number END
  FROM r WHERE id IS NULL AND what IN ('invoice', 'credit-note', 'customer-payment', 'supplier-payment', 'expense', 'journal', 'transfer', 'cheque', 'cheque-deposited', 'cheque-cleared', 'cheque-bounced', 'shipment-order', 'shipment-arrival', 'stock-count', 'quote', 'purchase-order', 'request');
INSERT INTO problems SELECT n, what || ' ' || number || ' is in the list twice' FROM r WHERE id IS NOT NULL AND (what, id) IN (SELECT what, id FROM r GROUP BY what, id HAVING count(*) > 1);
INSERT INTO problems SELECT n, 'invoice ' || r.number || ' was already sent to the Tax Authority with its old date, so it can''t be moved' FROM r JOIN Invoice i ON i.id = r.id WHERE r.what = 'invoice' AND i.etaStatus IN ('SUBMITTED', 'VALID', 'INVALID');
INSERT INTO problems SELECT n, 'credit note ' || r.number || ' was already sent to the Tax Authority with its old date, so it can''t be moved' FROM r JOIN CreditNote c ON c.id = r.id WHERE r.what = 'credit-note' AND c.etaStatus IN ('SUBMITTED', 'VALID', 'INVALID');
-- Numbers like RCV-2026-0004 carry the year, so a document can't move to another year.
INSERT INTO problems SELECT n, number || ' carries the year ' || strftime('%Y', was / 1000, 'unixepoch') || ', so it can''t move to ' || substr(new_date, 1, 4)
  FROM r WHERE was IS NOT NULL AND strftime('%Y', was / 1000, 'unixepoch') <> substr(new_date, 1, 4)
  AND (what IN ('customer-payment', 'supplier-payment', 'expense', 'journal', 'cheque', 'credit-note', 'quote', 'purchase-order', 'request', 'shipment-order'));

SELECT * FROM problems;
CREATE TEMP TABLE guard(n INTEGER CONSTRAINT "There are problems with the rows: they are listed above. Nothing was saved." CHECK (n = 0));
INSERT INTO guard SELECT count(*) FROM problems;

-- What is wrong with dates in the whole database, before and after: a change may not add to it.
CREATE TEMP VIEW date_rules AS
SELECT 'stock of batch ' || coalesce(l.supplierBatchNo, l.lotNo) || ' leaves on ' || date(m.date / 1000, 'unixepoch') || ', before it arrived on ' || date(l.receivedDate / 1000, 'unixepoch') AS problem
  FROM StockMove m JOIN Lot l ON l.id = m.lotId WHERE m.kind IN ('SALE', 'ADJUSTMENT', 'RETURN') AND m.date < l.receivedDate
UNION SELECT 'batch ' || coalesce(l.supplierBatchNo, l.lotNo) || ' is sold on ' || date(m.date / 1000, 'unixepoch') || ', after it expired on ' || date(l.expiryDate / 1000, 'unixepoch')
  FROM StockMove m JOIN Lot l ON l.id = m.lotId WHERE m.kind = 'SALE' AND l.expiryDate IS NOT NULL AND m.date > l.expiryDate
UNION SELECT 'credit note ' || c.number || ' is dated before its invoice ' || i.number
  FROM CreditNote c JOIN Invoice i ON i.id = c.invoiceId WHERE c.status <> 'CANCELLED' AND c.date < i.date
UNION SELECT 'cheque ' || number || ': the date on the cheque is before the day it was received or written' FROM Cheque WHERE dueDate < date
UNION SELECT 'cheque ' || number || ' was deposited, cleared or bounced before it was received or written' FROM Cheque WHERE depositedOn < date OR clearedOn < date OR bouncedOn < date
UNION SELECT 'cheque ' || number || ' cleared or bounced before it was deposited' FROM Cheque WHERE clearedOn < depositedOn OR bouncedOn < depositedOn
UNION SELECT 'shipment ' || ref || ' arrived before it left port' FROM Shipment WHERE arrivalDate < etd;
CREATE TEMP TABLE rules_before AS SELECT problem FROM date_rules;

UPDATE Invoice SET date = (SELECT ms FROM r WHERE what = 'invoice' AND id = Invoice.id),
  dueDate = dueDate + (SELECT ms - was FROM r WHERE what = 'invoice' AND id = Invoice.id)
  WHERE id IN (SELECT id FROM r WHERE what = 'invoice');
UPDATE StockMove SET date = (SELECT i.date FROM InvoiceLine l JOIN Invoice i ON i.id = l.invoiceId WHERE l.id = StockMove.invoiceLineId)
  WHERE kind = 'SALE' AND invoiceLineId IN (SELECT l.id FROM InvoiceLine l WHERE l.invoiceId IN (SELECT id FROM r WHERE what = 'invoice'));

UPDATE CreditNote SET date = (SELECT ms FROM r WHERE what = 'credit-note' AND id = CreditNote.id) WHERE id IN (SELECT id FROM r WHERE what = 'credit-note');
UPDATE StockMove SET date = (SELECT c.date FROM CreditNoteLine l JOIN CreditNote c ON c.id = l.creditNoteId WHERE l.id = StockMove.creditLineId)
  WHERE kind = 'RETURN' AND creditLineId IN (SELECT l.id FROM CreditNoteLine l WHERE l.creditNoteId IN (SELECT id FROM r WHERE what = 'credit-note'));

UPDATE CustomerPayment SET date = (SELECT ms FROM r WHERE what = 'customer-payment' AND id = CustomerPayment.id) WHERE id IN (SELECT id FROM r WHERE what = 'customer-payment');
UPDATE SupplierPayment SET date = (SELECT ms FROM r WHERE what = 'supplier-payment' AND id = SupplierPayment.id) WHERE id IN (SELECT id FROM r WHERE what = 'supplier-payment');
UPDATE Expense SET date = (SELECT ms FROM r WHERE what = 'expense' AND id = Expense.id) WHERE id IN (SELECT id FROM r WHERE what = 'expense');
UPDATE JournalEntry SET date = (SELECT ms FROM r WHERE what = 'journal' AND id = JournalEntry.id) WHERE id IN (SELECT id FROM r WHERE what = 'journal');
UPDATE Transfer SET date = (SELECT ms FROM r WHERE what = 'transfer' AND id = Transfer.id) WHERE id IN (SELECT id FROM r WHERE what = 'transfer');

UPDATE Cheque SET date = (SELECT ms FROM r WHERE what = 'cheque' AND id = Cheque.id) WHERE id IN (SELECT id FROM r WHERE what = 'cheque');
UPDATE Cheque SET depositedOn = (SELECT ms FROM r WHERE what = 'cheque-deposited' AND id = Cheque.id) WHERE id IN (SELECT id FROM r WHERE what = 'cheque-deposited');
UPDATE Cheque SET clearedOn = (SELECT ms FROM r WHERE what = 'cheque-cleared' AND id = Cheque.id) WHERE id IN (SELECT id FROM r WHERE what = 'cheque-cleared');
UPDATE Cheque SET bouncedOn = (SELECT ms FROM r WHERE what = 'cheque-bounced' AND id = Cheque.id) WHERE id IN (SELECT id FROM r WHERE what = 'cheque-bounced');

UPDATE Shipment SET orderDate = (SELECT ms FROM r WHERE what = 'shipment-order' AND id = Shipment.id) WHERE id IN (SELECT id FROM r WHERE what = 'shipment-order');
UPDATE Shipment SET arrivalDate = (SELECT ms FROM r WHERE what = 'shipment-arrival' AND id = Shipment.id) WHERE id IN (SELECT id FROM r WHERE what = 'shipment-arrival');
UPDATE Lot SET receivedDate = (SELECT s.arrivalDate FROM ShipmentLine sl JOIN Shipment s ON s.id = sl.shipmentId WHERE sl.id = Lot.shipmentLineId)
  WHERE shipmentLineId IN (SELECT sl.id FROM ShipmentLine sl WHERE sl.shipmentId IN (SELECT id FROM r WHERE what = 'shipment-arrival'));
UPDATE StockMove SET date = (SELECT receivedDate FROM Lot WHERE id = StockMove.lotId)
  WHERE kind = 'RECEIPT' AND lotId IN (SELECT l.id FROM Lot l JOIN ShipmentLine sl ON sl.id = l.shipmentLineId WHERE sl.shipmentId IN (SELECT id FROM r WHERE what = 'shipment-arrival'));

UPDATE StockMove SET date = (SELECT ms FROM r WHERE what = 'stock-count' AND id = StockMove.id) WHERE id IN (SELECT id FROM r WHERE what = 'stock-count');

UPDATE Quote SET date = (SELECT ms FROM r WHERE what = 'quote' AND id = Quote.id),
  validUntil = validUntil + (SELECT ms - was FROM r WHERE what = 'quote' AND id = Quote.id)
  WHERE id IN (SELECT id FROM r WHERE what = 'quote');
UPDATE PurchaseOrder SET date = (SELECT ms FROM r WHERE what = 'purchase-order' AND id = PurchaseOrder.id) WHERE id IN (SELECT id FROM r WHERE what = 'purchase-order');
UPDATE CustomerRequest SET date = (SELECT ms FROM r WHERE what = 'request' AND id = CustomerRequest.id) WHERE id IN (SELECT id FROM r WHERE what = 'request');

CREATE TEMP TABLE new_problems AS SELECT problem FROM date_rules EXCEPT SELECT problem FROM rules_before;
SELECT problem AS "these changes would make this wrong" FROM new_problems;
CREATE TEMP TABLE guard2(n INTEGER CONSTRAINT "These changes would put dates out of order: listed above. Nothing was saved." CHECK (n = 0));
INSERT INTO guard2 SELECT count(*) FROM new_problems;

SELECT what, number, ifnull(date(was / 1000, 'unixepoch'), '') AS was, new_date AS now FROM r ORDER BY n;

COMMIT;
