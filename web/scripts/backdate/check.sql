-- A health check of the database. It only reads: nothing is changed.
-- Run it before and after each change (run.cmd check.sql). Every list under "PROBLEMS" should be empty.
-- It also lists the names to use in the other files: bank and cash accounts, expense categories.

.headers on
.mode column

-- ============ FILL IN: the days to summarise ============
CREATE TEMP TABLE p AS SELECT '2026-12-01' AS from_date, '2026-12-31' AS to_date;
-- ============ END OF FILL IN ============

CREATE TEMP TABLE d AS SELECT CAST(strftime('%s', from_date) AS INTEGER) * 1000 AS f, CAST(strftime('%s', to_date) AS INTEGER) * 1000 AS t FROM p;

.print
.print ===== PROBLEMS: stock =====
SELECT i.code, coalesce(l.supplierBatchNo, l.lotNo) AS batch, l.qtyOnHand AS on_hand, round(ifnull(sum(m.qty), 0), 3) AS from_movements
FROM Lot l JOIN Item i ON i.id = l.itemId LEFT JOIN StockMove m ON m.lotId = l.id
GROUP BY l.id HAVING abs(l.qtyOnHand - ifnull(sum(m.qty), 0)) > 0.0005 OR l.qtyOnHand < 0;

.print
.print ===== PROBLEMS: dates out of order =====
SELECT 'stock of batch ' || coalesce(l.supplierBatchNo, l.lotNo) || ' leaves on ' || date(m.date / 1000, 'unixepoch') || ', before it arrived on ' || date(l.receivedDate / 1000, 'unixepoch') AS problem
  FROM StockMove m JOIN Lot l ON l.id = m.lotId WHERE m.kind IN ('SALE', 'ADJUSTMENT', 'RETURN') AND m.date < l.receivedDate
UNION ALL SELECT 'batch ' || coalesce(l.supplierBatchNo, l.lotNo) || ' is sold on ' || date(m.date / 1000, 'unixepoch') || ', after it expired on ' || date(l.expiryDate / 1000, 'unixepoch')
  FROM StockMove m JOIN Lot l ON l.id = m.lotId WHERE m.kind = 'SALE' AND l.expiryDate IS NOT NULL AND m.date > l.expiryDate
UNION ALL SELECT 'invoice ' || i.number || ' takes its stock on ' || date(m.date / 1000, 'unixepoch') || ', not on its date ' || date(i.date / 1000, 'unixepoch')
  FROM StockMove m JOIN InvoiceLine il ON il.id = m.invoiceLineId JOIN Invoice i ON i.id = il.invoiceId WHERE m.date <> i.date
UNION ALL SELECT 'credit note ' || c.number || ' returns its stock on ' || date(m.date / 1000, 'unixepoch') || ', not on its date'
  FROM StockMove m JOIN CreditNoteLine cl ON cl.id = m.creditLineId JOIN CreditNote c ON c.id = cl.creditNoteId WHERE m.date <> c.date
UNION ALL SELECT 'credit note ' || c.number || ' is dated before its invoice ' || i.number
  FROM CreditNote c JOIN Invoice i ON i.id = c.invoiceId WHERE c.status <> 'CANCELLED' AND c.date < i.date
UNION ALL SELECT 'shipment ' || s.ref || ': its batches arrived on another day than the shipment'
  FROM Lot l JOIN ShipmentLine sl ON sl.id = l.shipmentLineId JOIN Shipment s ON s.id = sl.shipmentId WHERE l.receivedDate <> s.arrivalDate
UNION ALL SELECT 'cheque ' || number || ' has its dates out of order' FROM Cheque
  WHERE dueDate < date OR depositedOn < date OR clearedOn < date OR bouncedOn < date OR clearedOn < depositedOn OR bouncedOn < depositedOn
UNION ALL SELECT 'invoice ' || number || ' is posted with no due date' FROM Invoice WHERE status = 'POSTED' AND dueDate IS NULL
UNION ALL SELECT 'a date with a time of day in ' || t || ' (dates must be whole days)' FROM (
  SELECT 'invoices' AS t FROM Invoice WHERE date % 86400000 <> 0 UNION SELECT 'stock movements' FROM StockMove WHERE date % 86400000 <> 0
  UNION SELECT 'payments received' FROM CustomerPayment WHERE date % 86400000 <> 0 UNION SELECT 'payments made' FROM SupplierPayment WHERE date % 86400000 <> 0
  UNION SELECT 'cheques' FROM Cheque WHERE date % 86400000 <> 0 OR dueDate % 86400000 <> 0 UNION SELECT 'expenses' FROM Expense WHERE date % 86400000 <> 0
  UNION SELECT 'batches' FROM Lot WHERE receivedDate % 86400000 <> 0 UNION SELECT 'dates stored as text' FROM Invoice WHERE typeof(date) <> 'integer');

.print
.print ===== PROBLEMS: numbering (a number the app will give next is already used) =====
SELECT c.key AS counter, c.value AS last_given, max(CAST(substr(x.number, length(c.key) + 2) AS INTEGER)) AS highest_used
FROM Counter c JOIN (
  SELECT number FROM CustomerPayment UNION ALL SELECT number FROM SupplierPayment UNION ALL SELECT number FROM Expense
  UNION ALL SELECT number FROM JournalEntry UNION ALL SELECT number FROM Cheque UNION ALL SELECT number FROM CreditNote
  UNION ALL SELECT number FROM Quote UNION ALL SELECT number FROM PurchaseOrder
  UNION ALL SELECT ref FROM Shipment UNION ALL SELECT lotNo FROM Lot UNION ALL SELECT number FROM Rfq UNION ALL SELECT number FROM CustomerRequest
) x ON x.number LIKE c.key || '-%'
GROUP BY c.key HAVING max(CAST(substr(x.number, length(c.key) + 2) AS INTEGER)) > c.value;
SELECT 'TAXED' AS counter, n.next AS next_taxed_number, 'already used: put the start number past it in Settings, or check typed numbers' AS problem
FROM (SELECT ifnull((SELECT value + 1 FROM Counter WHERE key = 'TAXED'), ifnull((SELECT value FROM Counter WHERE key = 'TAXED-START'), 1)) AS next) n
WHERE EXISTS (SELECT 1 FROM Invoice WHERE number = CAST(n.next AS TEXT));

.print
.print ===== Opening balances and their dates =====
SELECT 'customer' AS what, name, openingBalance AS amount, ifnull(date(openingBalanceDate / 1000, 'unixepoch'), 'NO DATE: counts from ' || date(createdAt / 1000, 'unixepoch')) AS dated
FROM Customer WHERE openingBalance <> 0
UNION ALL SELECT 'supplier', name, openingBalance || ' ' || currency, ifnull(date(openingBalanceDate / 1000, 'unixepoch'), 'NO DATE: counts from ' || date(createdAt / 1000, 'unixepoch'))
FROM Supplier WHERE openingBalance <> 0
UNION ALL SELECT 'bank or cash', name, openingBalance || ' ' || currency, ifnull(date(openingDate / 1000, 'unixepoch'), 'NO DATE: counts from ' || date(createdAt / 1000, 'unixepoch'))
FROM MoneyAccount WHERE openingBalance <> 0;
SELECT 'opening stock' AS what, date(l.receivedDate / 1000, 'unixepoch') AS dated, count(*) AS batches, round(sum(l.qtyReceived * l.unitCostEgp), 2) AS value_egp
FROM Lot l WHERE l.shipmentLineId IS NULL AND EXISTS (SELECT 1 FROM StockMove o WHERE o.lotId = l.id AND o.kind = 'OPENING')
GROUP BY l.receivedDate;

.print
.print ===== Each day between the dates above =====
SELECT day, sum(inv) AS invoices, round(sum(sales), 2) AS sales_net, sum(rcv) AS received, round(sum(rcv_amt), 2) AS received_egp,
  sum(pay) AS paid, sum(chq) AS cheques, sum(exp) AS expenses, sum(moves) AS stock_moves
FROM (
  SELECT date(i.date / 1000, 'unixepoch') AS day, 1 AS inv, (SELECT sum(qty * unitPrice) FROM InvoiceLine WHERE invoiceId = i.id) AS sales, 0 AS rcv, 0 AS rcv_amt, 0 AS pay, 0 AS chq, 0 AS exp, 0 AS moves
    FROM Invoice i WHERE i.status = 'POSTED' AND i.date BETWEEN (SELECT f FROM d) AND (SELECT t FROM d)
  UNION ALL SELECT date(date / 1000, 'unixepoch'), 0, 0, 1, amount, 0, 0, 0, 0 FROM CustomerPayment WHERE date BETWEEN (SELECT f FROM d) AND (SELECT t FROM d)
  UNION ALL SELECT date(date / 1000, 'unixepoch'), 0, 0, 0, 0, 1, 0, 0, 0 FROM SupplierPayment WHERE date BETWEEN (SELECT f FROM d) AND (SELECT t FROM d)
  UNION ALL SELECT date(date / 1000, 'unixepoch'), 0, 0, 0, 0, 0, 1, 0, 0 FROM Cheque WHERE date BETWEEN (SELECT f FROM d) AND (SELECT t FROM d)
  UNION ALL SELECT date(date / 1000, 'unixepoch'), 0, 0, 0, 0, 0, 0, 1, 0 FROM Expense WHERE date BETWEEN (SELECT f FROM d) AND (SELECT t FROM d)
  UNION ALL SELECT date(date / 1000, 'unixepoch'), 0, 0, 0, 0, 0, 0, 0, 1 FROM StockMove WHERE date BETWEEN (SELECT f FROM d) AND (SELECT t FROM d)
) GROUP BY day ORDER BY day;

.print
.print ===== Names to use: bank accounts and cash boxes =====
SELECT name, kind, currency, CASE WHEN active THEN 'in use' ELSE 'not in use' END AS state FROM MoneyAccount ORDER BY kind, name;

.print
.print ===== Names to use: expense categories =====
SELECT name AS category, code FROM LedgerAccount WHERE section IN ('SELLING', 'ADMIN', 'FINANCE') AND active AND code <> '6350' ORDER BY code;

.print
.print ===== Transfers (the id is what redate.sql needs) =====
SELECT x.id, date(x.date / 1000, 'unixepoch') AS date, f.name AS from_acc, t.name AS to_acc, x.amount
FROM Transfer x JOIN MoneyAccount f ON f.id = x.fromAccountId JOIN MoneyAccount t ON t.id = x.toAccountId
WHERE x.date BETWEEN (SELECT f FROM d) AND (SELECT t FROM d) ORDER BY x.date, x.id;
