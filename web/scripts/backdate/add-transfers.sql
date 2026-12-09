-- Add money moved between VIOCHEM's own accounts (a cash deposit, buying dollars…) with its real date.
-- Run with run.cmd (see README.md). If anything is wrong nothing is saved.

.bail on
.headers on
.mode column
BEGIN;

-- ============ FILL IN: one row per transfer ============
-- date       Day it moved, written 2026-12-03.
-- from_acc   The account it left, as named in the app.
-- to_acc     The account it went into, as named in the app.
-- amount     Taken out, in the first account's currency.
-- to_amount  Put in, in the second account's currency. NULL when both accounts hold the same currency.
-- note       Or NULL.
CREATE TEMP TABLE rows_in(date TEXT, from_acc TEXT, to_acc TEXT, amount REAL, to_amount REAL, note TEXT);
INSERT INTO rows_in VALUES
  ('2026-12-03', 'Cash box name', 'Bank account name', 1000, NULL, NULL);
-- ============ END OF FILL IN ============


-- Nothing below needs changing.

CREATE TEMP TABLE r AS
SELECT rowid AS n, date, trim(from_acc) AS from_acc, trim(to_acc) AS to_acc, amount, to_amount, nullif(trim(note), '') AS note,
  CAST(strftime('%s', date) AS INTEGER) * 1000 AS ms,
  (SELECT id FROM MoneyAccount WHERE name = trim(rows_in.from_acc)) AS fromId,
  (SELECT id FROM MoneyAccount WHERE name = trim(rows_in.to_acc)) AS toId
FROM rows_in;

CREATE TEMP TABLE problems(row INTEGER, problem TEXT);
INSERT INTO problems SELECT n, 'date "' || ifnull(date, '') || '" is not a date like 2026-12-03' FROM r WHERE date IS NULL OR date(date) IS NOT date;
INSERT INTO problems SELECT n, 'no bank account or cash box named "' || ifnull(from_acc, '') || '"' FROM r WHERE fromId IS NULL;
INSERT INTO problems SELECT n, 'no bank account or cash box named "' || ifnull(to_acc, '') || '"' FROM r WHERE toId IS NULL;
INSERT INTO problems SELECT n, 'choose two different accounts' FROM r WHERE fromId = toId;
INSERT INTO problems SELECT n, m.name || ' is not in use' FROM r JOIN MoneyAccount m ON m.id IN (r.fromId, r.toId) WHERE NOT m.active;
INSERT INTO problems SELECT n, 'amount must be more than 0' FROM r WHERE NOT (amount > 0);
INSERT INTO problems SELECT n, 'say how much ' || t.currency || ' arrived in ' || t.name || ' (to_amount)' FROM r JOIN MoneyAccount f ON f.id = r.fromId JOIN MoneyAccount t ON t.id = r.toId WHERE f.currency <> t.currency AND NOT (r.to_amount > 0);

SELECT * FROM problems;
CREATE TEMP TABLE guard(n INTEGER CONSTRAINT "There are problems with the rows: they are listed above. Nothing was saved." CHECK (n = 0));
INSERT INTO guard SELECT count(*) FROM problems;

CREATE TEMP TABLE now_ms AS SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS t;
INSERT INTO Transfer(date, fromAccountId, toAccountId, amount, toAmount, note, createdAt)
SELECT r.ms, r.fromId, r.toId, round(r.amount, 2), round(CASE WHEN f.currency = t.currency THEN r.amount ELSE r.to_amount END, 2), r.note, (SELECT t FROM now_ms) + r.n
FROM r JOIN MoneyAccount f ON f.id = r.fromId JOIN MoneyAccount t ON t.id = r.toId
ORDER BY r.ms, r.n;

SELECT x.id, date(x.date / 1000, 'unixepoch') AS date, f.name AS from_acc, t.name AS to_acc, x.amount, x.toAmount
FROM Transfer x JOIN MoneyAccount f ON f.id = x.fromAccountId JOIN MoneyAccount t ON t.id = x.toAccountId
WHERE x.createdAt > (SELECT t FROM now_ms) ORDER BY x.date, x.id;

COMMIT;
