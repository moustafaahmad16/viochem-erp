-- Add running costs (rent, salaries, transport…) with their real date.
-- Import costs (freight, duty, clearance) belong on the shipment instead, in the app.
-- Numbered EXP-2026-0001… like the app. Run with run.cmd (see README.md). If anything is wrong nothing is saved.

.bail on
.headers on
.mode column
BEGIN;

-- ============ FILL IN: one row per expense ============
-- date         Day it was paid, written 2026-12-03.
-- category     One of the expense categories in the app (the expense accounts of the chart, e.g. Rent),
--              spelled exactly as in the app.
-- description  Or NULL.
-- payee        Who was paid, or NULL.
-- amount       Before VAT, in EGP.
-- vat          VAT paid on it that can be claimed back, in EGP, or 0.
-- account      The EGP bank account or cash box it was paid from, as named in the app.
-- reference    Receipt or bill number, or NULL.
CREATE TEMP TABLE rows_in(date TEXT, category TEXT, description TEXT, payee TEXT, amount REAL, vat REAL, account TEXT, reference TEXT);
INSERT INTO rows_in VALUES
  ('2026-12-03', 'Rent', NULL, NULL, 1000, 0, 'Cash box name', NULL);
-- ============ END OF FILL IN ============


-- Nothing below needs changing.

CREATE TEMP TABLE r AS
SELECT rowid AS n, date, trim(category) AS category, nullif(trim(description), '') AS description, nullif(trim(payee), '') AS payee,
  amount, ifnull(vat, 0) AS vat, trim(account) AS account, nullif(trim(reference), '') AS reference,
  CAST(strftime('%s', date) AS INTEGER) * 1000 AS ms,
  (SELECT id FROM MoneyAccount WHERE name = trim(rows_in.account)) AS accountId,
  (SELECT name FROM LedgerAccount WHERE lower(name) = lower(trim(rows_in.category)) AND active AND section IN ('SELLING', 'ADMIN', 'FINANCE') AND code <> '6350') AS chart
FROM rows_in;

CREATE TEMP TABLE problems(row INTEGER, problem TEXT);
INSERT INTO problems SELECT n, 'date "' || ifnull(date, '') || '" is not a date like 2026-12-03' FROM r WHERE date IS NULL OR date(date) IS NOT date;
INSERT INTO problems SELECT n, 'no expense category "' || ifnull(category, '') || '": use one listed by check.sql' FROM r WHERE chart IS NULL;
INSERT INTO problems SELECT n, 'no bank account or cash box named "' || ifnull(account, '') || '"' FROM r WHERE accountId IS NULL;
INSERT INTO problems SELECT n, account || ' is not in use, or doesn''t hold EGP' FROM r JOIN MoneyAccount m ON m.id = r.accountId WHERE NOT m.active OR m.currency <> 'EGP';
INSERT INTO problems SELECT n, 'amount must be more than 0' FROM r WHERE NOT (amount > 0);
INSERT INTO problems SELECT n, 'VAT can''t be negative' FROM r WHERE NOT (vat >= 0);

SELECT * FROM problems;
CREATE TEMP TABLE guard(n INTEGER CONSTRAINT "There are problems with the rows: they are listed above. Nothing was saved." CHECK (n = 0));
INSERT INTO guard SELECT count(*) FROM problems;

CREATE TEMP TABLE now_ms AS SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS t;
CREATE TEMP TABLE q(n INTEGER);
CREATE TEMP TRIGGER add_row AFTER INSERT ON q
BEGIN
  INSERT INTO Counter(key, value) SELECT 'EXP-' || substr(date, 1, 4), 0 FROM r WHERE n = NEW.n ON CONFLICT(key) DO NOTHING;
  UPDATE Counter SET value = value + 1 WHERE key = (SELECT 'EXP-' || substr(date, 1, 4) FROM r WHERE n = NEW.n);
  INSERT INTO Expense(number, date, category, description, payee, amount, vat, accountId, reference, createdAt)
    SELECT printf('%s-%04d', c.key, c.value), r.ms, r.chart, r.description, r.payee, round(r.amount, 2), round(r.vat, 2), r.accountId, r.reference, (SELECT t FROM now_ms) + r.n
    FROM r JOIN Counter c ON c.key = 'EXP-' || substr(r.date, 1, 4) WHERE r.n = NEW.n;
END;
INSERT INTO q SELECT n FROM r ORDER BY ms, n;

SELECT e.number, date(e.date / 1000, 'unixepoch') AS date, e.category, e.amount, e.vat, m.name AS account
FROM Expense e LEFT JOIN MoneyAccount m ON m.id = e.accountId
WHERE e.createdAt > (SELECT t FROM now_ms) ORDER BY e.date, e.number;

COMMIT;
