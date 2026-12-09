-- Add money received from customers (cash or bank transfer) with its real date.
-- Cheques from customers go in add-cheques.sql instead.
-- Numbered RCV-2026-0001… like the app. Run with run.cmd (see README.md). If anything is wrong nothing is saved.

.bail on
.headers on
.mode column
BEGIN;

-- ============ FILL IN: one row per payment ============
-- date       Day the money was received, written 2026-12-03.
-- customer   Exactly as the customer's name is in the app.
-- account    The bank account or cash box it went into, as named in the app (an EGP one).
-- amount     In EGP.
-- method     CASH or BANK_TRANSFER.
-- invoice    The invoice number it pays, or NULL to pay their oldest unpaid invoices first.
-- reference  Bank reference or receipt number, or NULL.
-- notes      Or NULL.
CREATE TEMP TABLE rows_in(date TEXT, customer TEXT, account TEXT, amount REAL, method TEXT, invoice TEXT, reference TEXT, notes TEXT);
INSERT INTO rows_in VALUES
  ('2026-12-03', 'Customer name', 'Bank account name', 1000, 'BANK_TRANSFER', NULL, NULL, NULL);
-- ============ END OF FILL IN ============


-- Nothing below needs changing.

CREATE TEMP TABLE r AS
SELECT rowid AS n, date, trim(customer) AS customer, trim(account) AS account, amount, upper(trim(method)) AS method,
  nullif(trim(invoice), '') AS invoice, nullif(trim(reference), '') AS reference, nullif(trim(notes), '') AS notes,
  CAST(strftime('%s', date) AS INTEGER) * 1000 AS ms,
  (SELECT id FROM Customer WHERE name = trim(rows_in.customer)) AS customerId,
  (SELECT id FROM MoneyAccount WHERE name = trim(rows_in.account)) AS accountId,
  (SELECT id FROM Invoice WHERE number = trim(rows_in.invoice)) AS invoiceId
FROM rows_in;

CREATE TEMP TABLE problems(row INTEGER, problem TEXT);
INSERT INTO problems SELECT n, 'date "' || ifnull(date, '') || '" is not a date like 2026-12-03' FROM r WHERE date IS NULL OR date(date) IS NOT date;
INSERT INTO problems SELECT n, 'no customer named "' || ifnull(customer, '') || '"' FROM r WHERE customerId IS NULL;
INSERT INTO problems SELECT n, 'no bank account or cash box named "' || ifnull(account, '') || '"' FROM r WHERE accountId IS NULL;
INSERT INTO problems SELECT n, account || ' is not in use, or doesn''t hold EGP' FROM r JOIN MoneyAccount m ON m.id = r.accountId WHERE NOT m.active OR m.currency <> 'EGP';
INSERT INTO problems SELECT n, 'amount must be more than 0' FROM r WHERE NOT (amount > 0);
INSERT INTO problems SELECT n, 'method must be CASH or BANK_TRANSFER (cheques go in add-cheques.sql)' FROM r WHERE method IS NULL OR method NOT IN ('CASH', 'BANK_TRANSFER');
INSERT INTO problems SELECT n, 'no invoice numbered ' || invoice FROM r WHERE invoice IS NOT NULL AND invoiceId IS NULL;
INSERT INTO problems SELECT n, 'invoice ' || invoice || ' is for a different customer' FROM r JOIN Invoice i ON i.id = r.invoiceId WHERE i.customerId IS NOT r.customerId;
INSERT INTO problems SELECT n, 'invoice ' || invoice || ' isn''t posted' FROM r JOIN Invoice i ON i.id = r.invoiceId WHERE i.status <> 'POSTED';

SELECT * FROM problems;
CREATE TEMP TABLE guard(n INTEGER CONSTRAINT "There are problems with the rows: they are listed above. Nothing was saved." CHECK (n = 0));
INSERT INTO guard SELECT count(*) FROM problems;

CREATE TEMP TABLE now_ms AS SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS t;
CREATE TEMP TABLE q(n INTEGER);
CREATE TEMP TRIGGER add_row AFTER INSERT ON q
BEGIN
  INSERT INTO Counter(key, value) SELECT 'RCV-' || substr(date, 1, 4), 0 FROM r WHERE n = NEW.n ON CONFLICT(key) DO NOTHING;
  UPDATE Counter SET value = value + 1 WHERE key = (SELECT 'RCV-' || substr(date, 1, 4) FROM r WHERE n = NEW.n);
  INSERT INTO CustomerPayment(number, customerId, invoiceId, accountId, date, amount, method, reference, notes, createdAt)
    SELECT printf('%s-%04d', c.key, c.value), r.customerId, r.invoiceId, r.accountId, r.ms, round(r.amount, 2), r.method, r.reference, r.notes, (SELECT t FROM now_ms) + r.n
    FROM r JOIN Counter c ON c.key = 'RCV-' || substr(r.date, 1, 4) WHERE r.n = NEW.n;
END;
INSERT INTO q SELECT n FROM r ORDER BY ms, n;

SELECT p.number, date(p.date / 1000, 'unixepoch') AS date, c.name AS customer, p.amount, p.method, m.name AS account
FROM CustomerPayment p JOIN Customer c ON c.id = p.customerId LEFT JOIN MoneyAccount m ON m.id = p.accountId
WHERE p.createdAt > (SELECT t FROM now_ms) ORDER BY p.date, p.number;

COMMIT;
