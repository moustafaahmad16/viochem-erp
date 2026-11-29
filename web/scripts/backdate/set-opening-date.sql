-- Date every opening balance on the go-live day, whenever it was typed in.
--
-- Opening balances typed in on 10 Dec without a date count from 10 Dec, so anything dated 1–9 Dec
-- would come before them: invoices would find no stock, and balances would be wrong on those days.
-- This sets one date on: customers' and suppliers' opening balances, bank and cash opening
-- balances, and opening stock (the batches entered as opening stock, not ones from shipments).
-- Run it once after the opening data is in, before adding anything dated 1–9 Dec.
-- Run with run.cmd (see README.md). If anything is wrong nothing is saved.

.bail on
.headers on
.mode column
BEGIN;

-- ============ FILL IN ============
CREATE TEMP TABLE p AS SELECT '2026-12-01' AS opening_date;
-- ============ END OF FILL IN ============


-- Nothing below needs changing.

CREATE TEMP TABLE d AS SELECT opening_date AS day, CAST(strftime('%s', opening_date) AS INTEGER) * 1000 AS ms FROM p;

CREATE TEMP TABLE problems(problem TEXT);
INSERT INTO problems SELECT 'opening_date "' || ifnull(opening_date, '') || '" is not a date like 2026-12-01' FROM p WHERE opening_date IS NULL OR date(opening_date) IS NOT opening_date;
-- Opening stock can only move to a day on or before its first sale or count.
INSERT INTO problems
SELECT 'batch ' || coalesce(l.supplierBatchNo, l.lotNo) || ' of ' || i.code || ' was sold or counted on ' || date(min(m.date) / 1000, 'unixepoch') || ', before ' || (SELECT day FROM d)
FROM Lot l JOIN Item i ON i.id = l.itemId JOIN StockMove m ON m.lotId = l.id AND m.kind <> 'OPENING'
WHERE l.shipmentLineId IS NULL AND EXISTS (SELECT 1 FROM StockMove o WHERE o.lotId = l.id AND o.kind = 'OPENING')
GROUP BY l.id HAVING min(m.date) < (SELECT ms FROM d);

SELECT * FROM problems;
CREATE TEMP TABLE guard(n INTEGER CONSTRAINT "There are problems: they are listed above. Nothing was saved." CHECK (n = 0));
INSERT INTO guard SELECT count(*) FROM problems;

-- What changes.
SELECT 'customer' AS what, name, openingBalance AS amount, ifnull(date(openingBalanceDate / 1000, 'unixepoch'), 'no date (counts from the day typed in)') AS was
FROM Customer WHERE openingBalance <> 0 AND openingBalanceDate IS NOT (SELECT ms FROM d)
UNION ALL
SELECT 'supplier', name, openingBalance, ifnull(date(openingBalanceDate / 1000, 'unixepoch'), 'no date (counts from the day typed in)')
FROM Supplier WHERE openingBalance <> 0 AND openingBalanceDate IS NOT (SELECT ms FROM d)
UNION ALL
SELECT 'bank or cash', name, openingBalance, ifnull(date(openingDate / 1000, 'unixepoch'), 'no date (counts from the day typed in)')
FROM MoneyAccount WHERE openingBalance <> 0 AND openingDate IS NOT (SELECT ms FROM d)
UNION ALL
SELECT 'opening stock', i.code || ' ' || coalesce(l.supplierBatchNo, l.lotNo), l.qtyReceived, date(l.receivedDate / 1000, 'unixepoch')
FROM Lot l JOIN Item i ON i.id = l.itemId
WHERE l.shipmentLineId IS NULL AND l.receivedDate <> (SELECT ms FROM d) AND EXISTS (SELECT 1 FROM StockMove o WHERE o.lotId = l.id AND o.kind = 'OPENING');

UPDATE Customer SET openingBalanceDate = (SELECT ms FROM d) WHERE openingBalance <> 0;
UPDATE Supplier SET openingBalanceDate = (SELECT ms FROM d) WHERE openingBalance <> 0;
UPDATE MoneyAccount SET openingDate = (SELECT ms FROM d) WHERE openingBalance <> 0;
UPDATE Lot SET receivedDate = (SELECT ms FROM d)
WHERE shipmentLineId IS NULL AND id IN (SELECT lotId FROM StockMove WHERE kind = 'OPENING');
UPDATE StockMove SET date = (SELECT ms FROM d) WHERE kind = 'OPENING';

-- Worth a look: anything dated before the opening day.
SELECT 'dated before ' || (SELECT day FROM d) AS check_these, what, number, date FROM (
  SELECT 'invoice' AS what, number, date(date / 1000, 'unixepoch') AS date, date AS ms FROM Invoice WHERE status <> 'CANCELLED'
  UNION ALL SELECT 'payment received', number, date(date / 1000, 'unixepoch'), date FROM CustomerPayment
  UNION ALL SELECT 'payment made', number, date(date / 1000, 'unixepoch'), date FROM SupplierPayment
  UNION ALL SELECT 'cheque', number, date(date / 1000, 'unixepoch'), date FROM Cheque
  UNION ALL SELECT 'expense', number, date(date / 1000, 'unixepoch'), date FROM Expense
  UNION ALL SELECT 'journal', number, date(date / 1000, 'unixepoch'), date FROM JournalEntry
  UNION ALL SELECT 'transfer', CAST(id AS TEXT), date(date / 1000, 'unixepoch'), date FROM Transfer
) WHERE ms < (SELECT ms FROM d) ORDER BY ms;

COMMIT;
