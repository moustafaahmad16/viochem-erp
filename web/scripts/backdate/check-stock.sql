-- Every batch of one product: what is on hand now, and whether it could be sold on a given day.
-- Use it when add-invoices.sql says there isn't enough stock. It only reads: nothing is changed.

.headers on
.mode column

-- ============ FILL IN ============
CREATE TEMP TABLE p AS SELECT 'ITEM-CODE' AS item, '2026-12-03' AS on_date;
-- ============ END OF FILL IN ============

CREATE TEMP TABLE d AS SELECT trim(item) AS item, on_date, CAST(strftime('%s', on_date) AS INTEGER) * 1000 AS ms FROM p;

SELECT l.lotNo, l.supplierBatchNo AS supplier_batch, date(l.receivedDate / 1000, 'unixepoch') AS arrived,
  ifnull(date(l.expiryDate / 1000, 'unixepoch'), '') AS expires, l.qtyOnHand AS on_hand_now,
  CASE WHEN l.receivedDate > d.ms THEN 'no: not arrived yet'
       WHEN l.expiryDate IS NOT NULL AND l.expiryDate < d.ms THEN 'no: expired'
       WHEN l.qtyOnHand <= 0 THEN 'no: none left'
       ELSE 'yes' END AS sellable_on_date
FROM Lot l JOIN Item i ON i.id = l.itemId, d
WHERE i.code = d.item
ORDER BY l.expiryDate IS NULL, l.expiryDate, l.receivedDate, l.id;

.print
.print Movements of this product, newest first:
SELECT date(m.date / 1000, 'unixepoch') AS date, m.kind, coalesce(l.supplierBatchNo, l.lotNo) AS batch, m.qty, m.note
FROM StockMove m JOIN Lot l ON l.id = m.lotId JOIN Item i ON i.id = l.itemId, d
WHERE i.code = d.item ORDER BY m.date DESC, m.id DESC LIMIT 50;
