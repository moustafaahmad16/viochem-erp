-- Add money paid to suppliers (cash or bank transfer, any currency) with its real date.
-- Cheques written to suppliers go in add-cheques.sql instead.
-- Numbered PAY-2026-0001… like the app. Run with run.cmd (see README.md). If anything is wrong nothing is saved.

.bail on
.headers on
.mode column
BEGIN;

-- ============ FILL IN: one row per payment ============
-- date       Day it was paid, written 2026-12-03.
-- supplier   Exactly as the supplier's name is in the app.
-- account    The bank account or cash box it was paid from, as named in the app. It must hold the
--            payment's currency, or EGP (then the EGP amount at fx_rate leaves the account).
-- currency   The currency paid: USD, EUR, EGP…
-- amount     In that currency.
-- fx_rate    EGP for 1 unit of the currency on the day paid. 1 for EGP.
-- method     CASH or BANK_TRANSFER.
-- shipment   The shipment it pays (SHP-2026-0001), or NULL to pay their oldest unpaid shipments first.
-- reference  Swift or bank reference, or NULL.
-- notes      Or NULL.
CREATE TEMP TABLE rows_in(date TEXT, supplier TEXT, account TEXT, currency TEXT, amount REAL, fx_rate REAL, method TEXT, shipment TEXT, reference TEXT, notes TEXT);
INSERT INTO rows_in VALUES
  ('2026-12-03', 'Supplier name', 'Bank account name', 'USD', 1000, 49.5, 'BANK_TRANSFER', NULL, NULL, NULL);
-- ============ END OF FILL IN ============


-- Nothing below needs changing.

CREATE TEMP TABLE r AS
SELECT rowid AS n, date, trim(supplier) AS supplier, trim(account) AS account, upper(trim(currency)) AS currency, amount,
  CASE WHEN upper(trim(currency)) = 'EGP' THEN 1 ELSE fx_rate END AS fx_rate, upper(trim(method)) AS method,
  nullif(trim(shipment), '') AS shipment, nullif(trim(reference), '') AS reference, nullif(trim(notes), '') AS notes,
  CAST(strftime('%s', date) AS INTEGER) * 1000 AS ms,
  (SELECT id FROM Supplier WHERE name = trim(rows_in.supplier)) AS supplierId,
  (SELECT id FROM MoneyAccount WHERE name = trim(rows_in.account)) AS accountId,
  (SELECT id FROM Shipment WHERE ref = trim(rows_in.shipment)) AS shipmentId
FROM rows_in;

CREATE TEMP TABLE problems(row INTEGER, problem TEXT);
INSERT INTO problems SELECT n, 'date "' || ifnull(date, '') || '" is not a date like 2026-12-03' FROM r WHERE date IS NULL OR date(date) IS NOT date;
INSERT INTO problems SELECT n, 'no supplier named "' || ifnull(supplier, '') || '"' FROM r WHERE supplierId IS NULL;
INSERT INTO problems SELECT n, 'no bank account or cash box named "' || ifnull(account, '') || '"' FROM r WHERE accountId IS NULL;
INSERT INTO problems SELECT n, account || ' is not in use' FROM r JOIN MoneyAccount m ON m.id = r.accountId WHERE NOT m.active;
INSERT INTO problems SELECT n, account || ' holds ' || m.currency || ', so it can''t pay in ' || r.currency FROM r JOIN MoneyAccount m ON m.id = r.accountId WHERE m.currency <> r.currency AND m.currency <> 'EGP';
INSERT INTO problems SELECT n, 'currency must be 3 letters, like USD' FROM r WHERE currency IS NULL OR length(currency) <> 3 OR currency GLOB '*[^A-Z]*';
INSERT INTO problems SELECT n, 'amount must be more than 0' FROM r WHERE NOT (amount > 0);
INSERT INTO problems SELECT n, 'fx_rate must be more than 0' FROM r WHERE NOT (fx_rate > 0);
INSERT INTO problems SELECT n, 'method must be CASH or BANK_TRANSFER (cheques go in add-cheques.sql)' FROM r WHERE method IS NULL OR method NOT IN ('CASH', 'BANK_TRANSFER');
INSERT INTO problems SELECT n, 'no shipment ' || shipment FROM r WHERE shipment IS NOT NULL AND shipmentId IS NULL;
INSERT INTO problems SELECT n, shipment || ' is from a different supplier' FROM r JOIN Shipment s ON s.id = r.shipmentId WHERE s.supplierId IS NOT r.supplierId;
INSERT INTO problems SELECT n, shipment || ' is billed in ' || s.currency || ', so pay it in ' || s.currency FROM r JOIN Shipment s ON s.id = r.shipmentId WHERE s.currency <> r.currency;

SELECT * FROM problems;
CREATE TEMP TABLE guard(n INTEGER CONSTRAINT "There are problems with the rows: they are listed above. Nothing was saved." CHECK (n = 0));
INSERT INTO guard SELECT count(*) FROM problems;

CREATE TEMP TABLE now_ms AS SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS t;
CREATE TEMP TABLE q(n INTEGER);
CREATE TEMP TRIGGER add_row AFTER INSERT ON q
BEGIN
  INSERT INTO Counter(key, value) SELECT 'PAY-' || substr(date, 1, 4), 0 FROM r WHERE n = NEW.n ON CONFLICT(key) DO NOTHING;
  UPDATE Counter SET value = value + 1 WHERE key = (SELECT 'PAY-' || substr(date, 1, 4) FROM r WHERE n = NEW.n);
  INSERT INTO SupplierPayment(number, supplierId, shipmentId, accountId, date, currency, amount, fxRate, method, reference, notes, createdAt)
    SELECT printf('%s-%04d', c.key, c.value), r.supplierId, r.shipmentId, r.accountId, r.ms, r.currency, round(r.amount, 2), r.fx_rate, r.method, r.reference, r.notes, (SELECT t FROM now_ms) + r.n
    FROM r JOIN Counter c ON c.key = 'PAY-' || substr(r.date, 1, 4) WHERE r.n = NEW.n;
END;
INSERT INTO q SELECT n FROM r ORDER BY ms, n;

SELECT p.number, date(p.date / 1000, 'unixepoch') AS date, s.name AS supplier, p.currency, p.amount, p.fxRate, m.name AS account
FROM SupplierPayment p JOIN Supplier s ON s.id = p.supplierId LEFT JOIN MoneyAccount m ON m.id = p.accountId
WHERE p.createdAt > (SELECT t FROM now_ms) ORDER BY p.date, p.number;

COMMIT;
