-- Add posted sales invoices with their real (past) dates, straight into the database.
--
-- Does exactly what pressing Post does in the app: takes the stock out of batches on the
-- invoice's date (earliest expiry first, or the batch named), never sells a batch that had
-- not arrived yet or had expired on that date, numbers the invoice, and sets its due date
-- from the customer's payment terms. The books, balances and reports then follow by themselves.
--
-- Run with run.cmd (see README.md). If anything is wrong nothing is saved.
-- The rows can be in any order: invoices are posted oldest first.

.bail on
.headers on
.mode column
BEGIN;
CREATE TEMP TABLE version_guard(ok INTEGER CONSTRAINT "This needs sqlite3 version 3.47 or newer: download the latest (see README.md). Nothing was saved." CHECK (ok));
INSERT INTO version_guard SELECT CAST(substr(sqlite_version(), 1, instr(sqlite_version(), '.') - 1) AS INTEGER) * 1000
  + CAST(substr(substr(sqlite_version(), instr(sqlite_version(), '.') + 1), 1, instr(substr(sqlite_version(), instr(sqlite_version(), '.') + 1) || '.', '.') - 1) AS INTEGER) >= 3047;

-- ============ FILL IN: one row per invoice line ============
-- ref            Any label that groups lines into one invoice (A1, A2...). Same ref = same invoice.
-- date           Invoice date, written 2026-12-03.
-- customer       Exactly as the customer's name is in the app.
-- kind           TAXED or NON_TAXED.
-- wht            1 if the customer deducts 1% withholding tax, else 0.
-- number         The number the invoice already has (paper or old system), or NULL to number it
--                like the app does (next taxed number, or NT-…).
-- item           Product code.
-- qty            Quantity, in the product's unit.
-- price          Unit price before VAT, in EGP.
-- batch          A batch the customer asked for (LOT-2026-0001 or the supplier's batch number),
--                or NULL to take earliest expiry first.
-- delivery_note  Warehouse delivery note number, or NULL.
-- eta_uuid       If this invoice was already sent to the Tax Authority from the ETA portal, its UUID,
--                so the app doesn't send it again. Otherwise NULL.
-- notes          Or NULL.
CREATE TEMP TABLE inv_in(ref TEXT, date TEXT, customer TEXT, kind TEXT, wht INTEGER, number TEXT, item TEXT, qty REAL, price REAL, batch TEXT, delivery_note TEXT, eta_uuid TEXT, notes TEXT);
INSERT INTO inv_in VALUES
  ('A1', '2026-12-02', 'Customer name', 'TAXED', 0, NULL, 'ITEM-CODE', 10, 400, NULL, NULL, NULL, NULL);
-- ============ END OF FILL IN ============


-- Nothing below needs changing.

CREATE TEMP TABLE inv_line AS
SELECT i.rowid AS n, trim(i.ref) AS ref, i.date, i.qty, i.price, i.batch,
  CAST(strftime('%s', i.date) AS INTEGER) * 1000 AS ms,
  (SELECT id FROM Customer WHERE name = trim(i.customer)) AS customerId,
  (SELECT id FROM Item WHERE code = trim(i.item)) AS itemId,
  i.customer, i.item
FROM inv_in i;
UPDATE inv_line SET batch = NULL WHERE trim(batch) = '';

CREATE TEMP TABLE inv_head AS
SELECT trim(i.ref) AS ref, min(i.rowid) AS first FROM inv_in i GROUP BY trim(i.ref);
ALTER TABLE inv_head ADD COLUMN date TEXT;
ALTER TABLE inv_head ADD COLUMN ms INTEGER;
ALTER TABLE inv_head ADD COLUMN customerId INTEGER;
ALTER TABLE inv_head ADD COLUMN kind TEXT;
ALTER TABLE inv_head ADD COLUMN wht INTEGER;
ALTER TABLE inv_head ADD COLUMN number TEXT;
ALTER TABLE inv_head ADD COLUMN delivery_note TEXT;
ALTER TABLE inv_head ADD COLUMN eta_uuid TEXT;
ALTER TABLE inv_head ADD COLUMN notes TEXT;
UPDATE inv_head SET
  date = (SELECT date FROM inv_in WHERE rowid = first),
  ms = CAST(strftime('%s', (SELECT date FROM inv_in WHERE rowid = first)) AS INTEGER) * 1000,
  customerId = (SELECT id FROM Customer WHERE name = (SELECT trim(customer) FROM inv_in WHERE rowid = first)),
  kind = (SELECT upper(trim(kind)) FROM inv_in WHERE rowid = first),
  wht = (SELECT wht FROM inv_in WHERE rowid = first),
  number = (SELECT nullif(trim(number), '') FROM inv_in WHERE rowid = first),
  delivery_note = (SELECT nullif(trim(delivery_note), '') FROM inv_in WHERE rowid = first),
  eta_uuid = (SELECT nullif(trim(eta_uuid), '') FROM inv_in WHERE rowid = first),
  notes = (SELECT nullif(trim(notes), '') FROM inv_in WHERE rowid = first);

-- The batch named on a line: the system's lot number, or the supplier's batch number, of that product.
ALTER TABLE inv_line ADD COLUMN lotId INTEGER;
UPDATE inv_line SET lotId = (SELECT l.id FROM Lot l WHERE l.itemId = inv_line.itemId AND (l.lotNo = trim(inv_line.batch) OR l.supplierBatchNo = trim(inv_line.batch)) ORDER BY l.lotNo = trim(inv_line.batch) DESC, l.id LIMIT 1)
WHERE batch IS NOT NULL;

-- Everything wrong with the rows, all at once.
CREATE TEMP TABLE problems(ref TEXT, problem TEXT);
INSERT INTO problems SELECT ref, 'date "' || ifnull(date, '') || '" is not a date like 2026-12-03' FROM inv_line WHERE date IS NULL OR date(date) IS NOT date;
INSERT INTO problems SELECT ref, 'no customer named "' || ifnull(customer, '') || '"' FROM inv_line WHERE customerId IS NULL;
INSERT INTO problems SELECT ref, 'no product with code "' || ifnull(item, '') || '"' FROM inv_line WHERE itemId IS NULL;
INSERT INTO problems SELECT ref, 'quantity must be more than 0' FROM inv_line WHERE NOT (qty > 0);
INSERT INTO problems SELECT ref, 'price must be more than 0' FROM inv_line WHERE NOT (price > 0);
INSERT INTO problems SELECT ref, 'no batch "' || batch || '" of ' || item FROM inv_line WHERE batch IS NOT NULL AND itemId IS NOT NULL AND lotId IS NULL;
INSERT INTO problems SELECT ref, 'kind must be TAXED or NON_TAXED' FROM inv_head WHERE kind IS NULL OR kind NOT IN ('TAXED', 'NON_TAXED');
INSERT INTO problems SELECT ref, 'wht must be 0 or 1' FROM inv_head WHERE wht IS NULL OR wht NOT IN (0, 1);
INSERT INTO problems SELECT ref, 'a non-taxed invoice has no withholding tax: put wht 0' FROM inv_head WHERE kind = 'NON_TAXED' AND wht = 1;
INSERT INTO problems SELECT ref, 'invoice number ' || number || ' is already used in the app' FROM inv_head WHERE number IN (SELECT number FROM Invoice);
INSERT INTO problems SELECT ref, 'invoice number ' || number || ' is given to more than one ref' FROM inv_head WHERE number IN (SELECT number FROM inv_head GROUP BY number HAVING count(*) > 1);
INSERT INTO problems SELECT ref, 'invoice numbers can''t start with DRAFT-' FROM inv_head WHERE number LIKE 'DRAFT-%';
INSERT INTO problems SELECT ref, 'ETA UUID is already on another invoice' FROM inv_head WHERE eta_uuid IN (SELECT etaUuid FROM Invoice WHERE etaUuid IS NOT NULL) OR eta_uuid IN (SELECT eta_uuid FROM inv_head GROUP BY eta_uuid HAVING count(*) > 1);
INSERT INTO problems SELECT trim(i.ref), 'lines of one ref must have the same date, customer, kind, wht, number, delivery note, ETA UUID and notes'
FROM inv_in i JOIN inv_head h ON h.ref = trim(i.ref)
WHERE i.date IS NOT h.date OR trim(i.customer) IS NOT (SELECT trim(customer) FROM inv_in WHERE rowid = h.first) OR upper(trim(i.kind)) IS NOT h.kind
   OR i.wht IS NOT h.wht OR nullif(trim(i.number), '') IS NOT h.number OR nullif(trim(i.delivery_note), '') IS NOT h.delivery_note
   OR nullif(trim(i.eta_uuid), '') IS NOT h.eta_uuid OR nullif(trim(i.notes), '') IS NOT h.notes
GROUP BY trim(i.ref);

SELECT * FROM problems;
CREATE TEMP TABLE guard(n INTEGER CONSTRAINT "There are problems with the rows: they are listed above. Nothing was saved." CHECK (n = 0));
INSERT INTO guard SELECT count(*) FROM problems;

-- Now post each invoice in date order, then its lines in the order written.
CREATE TEMP TABLE now_ms AS SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS t;
CREATE TEMP TABLE posted(ref TEXT, invoiceId INTEGER, number TEXT);
CREATE TEMP TABLE head_q(ref TEXT);
CREATE TEMP TABLE line_q(n INTEGER);

CREATE TEMP TRIGGER post_invoice AFTER INSERT ON head_q
BEGIN
  -- The app's numbering: taxed invoices continue from the last one (or the start number set in
  -- Settings), non-taxed ones are NT-0, NT-1… A number already given is kept as it is.
  INSERT INTO Counter(key, value)
    SELECT 'TAXED', ifnull((SELECT value FROM Counter WHERE key = 'TAXED-START'), 1) - 1
    FROM inv_head h WHERE h.ref = NEW.ref AND h.number IS NULL AND h.kind = 'TAXED'
    ON CONFLICT(key) DO NOTHING;
  INSERT INTO Counter(key, value)
    SELECT 'NT', -1 FROM inv_head h WHERE h.ref = NEW.ref AND h.number IS NULL AND h.kind = 'NON_TAXED'
    ON CONFLICT(key) DO NOTHING;
  UPDATE Counter SET value = value + 1
    WHERE key = (SELECT CASE kind WHEN 'TAXED' THEN 'TAXED' ELSE 'NT' END FROM inv_head WHERE ref = NEW.ref AND number IS NULL);
  INSERT INTO posted(ref, number)
    SELECT h.ref, coalesce(h.number, CASE h.kind WHEN 'TAXED' THEN CAST((SELECT value FROM Counter WHERE key = 'TAXED') AS TEXT) ELSE 'NT-' || (SELECT value FROM Counter WHERE key = 'NT') END)
    FROM inv_head h WHERE h.ref = NEW.ref;
  SELECT RAISE(ABORT, 'Invoice ' || NEW.ref || ': the next number, ' || (SELECT number FROM posted WHERE ref = NEW.ref) || ', is already used by an invoice typed in by hand. Give the invoices in this file their numbers. Nothing was saved.')
    WHERE (SELECT number FROM posted WHERE ref = NEW.ref) IN (SELECT number FROM Invoice);

  INSERT INTO Invoice(number, customerId, date, dueDate, etaStatus, etaUuid, status, kind, vatRate, whtRate, deliveryNoteNo, notes, createdAt, postedAt)
    SELECT p.number, h.customerId, h.ms, h.ms + c.paymentTermsDays * 86400000,
      CASE WHEN h.eta_uuid IS NULL THEN 'NOT_SENT' ELSE 'VALID' END, h.eta_uuid, 'POSTED', h.kind,
      CASE h.kind WHEN 'TAXED' THEN 14 ELSE 0 END, CASE WHEN h.kind = 'TAXED' AND h.wht = 1 THEN 1 ELSE 0 END,
      h.delivery_note, h.notes, (SELECT t FROM now_ms), (SELECT t FROM now_ms)
    FROM inv_head h JOIN posted p ON p.ref = h.ref JOIN Customer c ON c.id = h.customerId
    WHERE h.ref = NEW.ref;
  UPDATE posted SET invoiceId = (SELECT id FROM Invoice WHERE number = posted.number) WHERE ref = NEW.ref;

  INSERT INTO line_q SELECT n FROM inv_line WHERE ref = NEW.ref ORDER BY n;
END;

CREATE TEMP TRIGGER post_line AFTER INSERT ON line_q
BEGIN
  INSERT INTO InvoiceLine(invoiceId, itemId, lotId, qty, unitPrice)
    SELECT p.invoiceId, l.itemId, l.lotId, l.qty, l.price FROM inv_line l JOIN posted p ON p.ref = l.ref WHERE l.n = NEW.n;

  -- Batches that can be sold on the invoice date: arrived by then, not expired, with stock left.
  SELECT RAISE(ABORT, 'Invoice ' || (SELECT ref || ' (' || date || '): not enough ' || item || coalesce(' in batch ' || batch, '') || ' in stock on that date, after the invoices before it. Batches that had expired or had not arrived yet don''t count. See check-stock.sql. Nothing was saved.' FROM inv_line WHERE n = NEW.n))
    WHERE (SELECT ifnull(sum(lot.qtyOnHand), 0) FROM Lot lot, inv_line l
           WHERE l.n = NEW.n AND lot.itemId = l.itemId AND (l.lotId IS NULL OR lot.id = l.lotId)
             AND lot.qtyOnHand > 0 AND lot.receivedDate <= l.ms AND (lot.expiryDate IS NULL OR lot.expiryDate >= l.ms))
          < (SELECT qty FROM inv_line WHERE n = NEW.n) - 0.0005;

  -- Earliest expiry first (no expiry last), then earliest arrival: the same order as the app.
  INSERT INTO StockMove(lotId, date, kind, qty, unitCostEgp, invoiceLineId, note, createdAt)
    SELECT s.id, s.ms, 'SALE', -round(min(s.qtyOnHand, s.want - (s.cum - s.qtyOnHand)), 3), s.unitCostEgp,
      (SELECT max(id) FROM InvoiceLine), s.number, (SELECT t FROM now_ms)
    FROM (
      SELECT lot.id, lot.qtyOnHand, lot.unitCostEgp, l.ms, l.qty AS want, p.number,
        sum(lot.qtyOnHand) OVER (ORDER BY lot.expiryDate IS NULL, lot.expiryDate, lot.receivedDate, lot.id ROWS UNBOUNDED PRECEDING) AS cum
      FROM Lot lot, inv_line l, posted p
      WHERE l.n = NEW.n AND p.ref = l.ref AND lot.itemId = l.itemId AND (l.lotId IS NULL OR lot.id = l.lotId)
        AND lot.qtyOnHand > 0 AND lot.receivedDate <= l.ms AND (lot.expiryDate IS NULL OR lot.expiryDate >= l.ms)
    ) s
    WHERE s.cum - s.qtyOnHand < s.want - 0.0005
    ORDER BY s.cum;

  UPDATE Lot SET qtyOnHand = round(qtyOnHand + (SELECT sum(m.qty) FROM StockMove m WHERE m.lotId = Lot.id AND m.invoiceLineId = (SELECT max(id) FROM InvoiceLine)), 3)
    WHERE id IN (SELECT lotId FROM StockMove WHERE invoiceLineId = (SELECT max(id) FROM InvoiceLine));
END;

INSERT INTO head_q SELECT ref FROM inv_head ORDER BY date, first;

-- What was added.
SELECT p.number AS invoice, h.date, c.name AS customer, h.kind,
  (SELECT count(*) FROM InvoiceLine WHERE invoiceId = p.invoiceId) AS lines,
  (SELECT round(sum(qty * unitPrice), 2) FROM InvoiceLine WHERE invoiceId = p.invoiceId) AS net_egp
FROM posted p JOIN inv_head h ON h.ref = p.ref JOIN Customer c ON c.id = h.customerId ORDER BY h.date, p.invoiceId;

COMMIT;
