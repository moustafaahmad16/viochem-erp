-- Add manual journal entries (capital, loans, VAT paid to the tax authority…) with their real date.
-- Like the app, only for what no document records: customers, suppliers, stock and goods in transit
-- are kept from documents and can't be used here. Numbered JV-2026-0001…
-- Run with run.cmd (see README.md). If anything is wrong nothing is saved.

.bail on
.headers on
.mode column
BEGIN;

-- ============ FILL IN: one row per line; lines with the same ref make one entry ============
-- ref        Any label that groups lines into one entry (J1, J2…).
-- date       Written 2026-12-03 (the same on every line of an entry).
-- memo       What the entry is for (the same on every line of an entry).
-- account    A chart account code (3100, 2310…) or the name of an EGP bank account or cash box.
-- debit      Amount, or 0.
-- credit     Amount, or 0. Each line has a debit or a credit, not both.
-- line_memo  Or NULL.
CREATE TEMP TABLE rows_in(ref TEXT, date TEXT, memo TEXT, account TEXT, debit REAL, credit REAL, line_memo TEXT);
INSERT INTO rows_in VALUES
  ('J1', '2026-12-03', 'Capital paid in', 'Bank account name', 100000, 0, NULL),
  ('J1', '2026-12-03', 'Capital paid in', '3100', 0, 100000, NULL);
-- ============ END OF FILL IN ============


-- Nothing below needs changing.

CREATE TEMP TABLE r AS
SELECT rowid AS n, trim(ref) AS ref, date, trim(memo) AS memo, trim(account) AS account, ifnull(debit, 0) AS debit, ifnull(credit, 0) AS credit,
  nullif(trim(line_memo), '') AS line_memo,
  (SELECT id FROM LedgerAccount WHERE code = trim(rows_in.account)) AS ledgerId,
  (SELECT id FROM MoneyAccount WHERE name = trim(rows_in.account)) AS moneyId
FROM rows_in;
CREATE TEMP TABLE e AS
SELECT ref, min(n) AS first, min(date) AS date, min(memo) AS memo, CAST(strftime('%s', min(date)) AS INTEGER) * 1000 AS ms,
  count(*) AS lines, round(sum(debit), 2) AS debit, round(sum(credit), 2) AS credit, count(DISTINCT date) AS dates, count(DISTINCT memo) AS memos
FROM r GROUP BY ref;

CREATE TEMP TABLE problems(ref TEXT, problem TEXT);
INSERT INTO problems SELECT ref, 'date "' || ifnull(date, '') || '" is not a date like 2026-12-03' FROM r WHERE date IS NULL OR date(date) IS NOT date;
INSERT INTO problems SELECT ref, 'every line of an entry needs the same date and memo' FROM e WHERE dates <> 1 OR memos <> 1;
INSERT INTO problems SELECT ref, 'say what the entry is for (memo)' FROM r WHERE memo IS NULL OR memo = '';
INSERT INTO problems SELECT ref, 'an entry needs at least two lines' FROM e WHERE lines < 2;
INSERT INTO problems SELECT ref, 'debits (' || debit || ') and credits (' || credit || ') must be equal' FROM e WHERE debit <> credit;
INSERT INTO problems SELECT ref, 'no chart account code or EGP bank account / cash box "' || ifnull(account, '') || '"' FROM r WHERE ledgerId IS NULL AND moneyId IS NULL;
INSERT INTO problems SELECT r.ref, a.code || ' ' || a.name || ' is kept from documents, or not in use' FROM r JOIN LedgerAccount a ON a.id = r.ledgerId WHERE a.system OR NOT a.active;
INSERT INTO problems SELECT r.ref, m.name || ' is not in use, or doesn''t hold EGP' FROM r JOIN MoneyAccount m ON m.id = r.moneyId WHERE r.ledgerId IS NULL AND (NOT m.active OR m.currency <> 'EGP');
INSERT INTO problems SELECT ref, 'amounts can''t be negative' FROM r WHERE debit < 0 OR credit < 0;
INSERT INTO problems SELECT ref, 'put each line''s amount in debit or credit, not both' FROM r WHERE debit <> 0 AND credit <> 0;

SELECT * FROM problems;
CREATE TEMP TABLE guard(n INTEGER CONSTRAINT "There are problems with the rows: they are listed above. Nothing was saved." CHECK (n = 0));
INSERT INTO guard SELECT count(*) FROM problems;

CREATE TEMP TABLE now_ms AS SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS t;
CREATE TEMP TABLE q(ref TEXT);
CREATE TEMP TRIGGER add_entry AFTER INSERT ON q
BEGIN
  INSERT INTO Counter(key, value) SELECT 'JV-' || substr(date, 1, 4), 0 FROM e WHERE ref = NEW.ref ON CONFLICT(key) DO NOTHING;
  UPDATE Counter SET value = value + 1 WHERE key = (SELECT 'JV-' || substr(date, 1, 4) FROM e WHERE ref = NEW.ref);
  INSERT INTO JournalEntry(number, date, memo, createdBy, createdAt)
    SELECT printf('%s-%04d', c.key, c.value), e.ms, e.memo, 'database', (SELECT t FROM now_ms) + e.first
    FROM e JOIN Counter c ON c.key = 'JV-' || substr(e.date, 1, 4) WHERE e.ref = NEW.ref;
  INSERT INTO JournalLine(entryId, ledgerAccountId, moneyAccountId, debit, credit, memo)
    SELECT (SELECT max(id) FROM JournalEntry), r.ledgerId, CASE WHEN r.ledgerId IS NULL THEN r.moneyId END, round(r.debit, 2), round(r.credit, 2), r.line_memo
    FROM r WHERE r.ref = NEW.ref AND (r.debit <> 0 OR r.credit <> 0) ORDER BY r.n;
END;
INSERT INTO q SELECT ref FROM e ORDER BY ms, first;

SELECT j.number, date(j.date / 1000, 'unixepoch') AS date, j.memo, sum(l.debit) AS debit, sum(l.credit) AS credit
FROM JournalEntry j JOIN JournalLine l ON l.entryId = j.id WHERE j.createdAt > (SELECT t FROM now_ms) GROUP BY j.id ORDER BY j.date, j.number;

COMMIT;
