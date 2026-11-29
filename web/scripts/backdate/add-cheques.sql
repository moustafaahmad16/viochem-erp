-- Add cheques received from customers or written to suppliers, with their real dates and what
-- happened to them since (deposited, cleared, bounced). Numbered CHQ-2026-0001… like the app.
-- A received cheque settles the customer on the day received; the bank balance moves when it clears.
-- Run with run.cmd (see README.md). If anything is wrong nothing is saved.

.bail on
.headers on
.mode column
BEGIN;

-- ============ FILL IN: one row per cheque ============
-- direction     RECEIVED (from a customer) or ISSUED (written to a supplier).
-- cheque_no     The number printed on the cheque.
-- bank          The bank it is drawn on, or NULL (for ISSUED, NULL means the account's name).
-- party         The customer (RECEIVED) or supplier (ISSUED), exactly as named in the app.
-- paying        The invoice number (RECEIVED) or shipment SHP-… (ISSUED) it pays, or NULL.
-- date          Day it was received or written, written 2026-12-03.
-- due_date      The date on the cheque: it can't be cashed before.
-- amount        In EGP.
-- status        PENDING (in hand / not cashed yet), DEPOSITED (received, handed to the bank),
--               CLEARED (the money moved) or BOUNCED.
-- account       RECEIVED: the EGP bank account it was deposited into (needed for DEPOSITED and CLEARED).
--               ISSUED: the EGP bank account it is drawn on (always needed).
-- deposited_on  RECEIVED, DEPOSITED or CLEARED: the day handed to the bank. Else NULL.
-- cleared_on    CLEARED: the day the money moved. Else NULL.
-- bounced_on    BOUNCED: the day it was refused or returned. Else NULL.
-- notes         Or NULL.
CREATE TEMP TABLE rows_in(direction TEXT, cheque_no TEXT, bank TEXT, party TEXT, paying TEXT, date TEXT, due_date TEXT, amount REAL, status TEXT, account TEXT, deposited_on TEXT, cleared_on TEXT, bounced_on TEXT, notes TEXT);
INSERT INTO rows_in VALUES
  ('RECEIVED', '100234', 'NBE', 'Customer name', NULL, '2026-12-03', '2027-01-15', 25000, 'PENDING', NULL, NULL, NULL, NULL, NULL);
-- ============ END OF FILL IN ============


-- Nothing below needs changing.

CREATE TEMP TABLE r AS
SELECT rowid AS n, upper(trim(direction)) AS direction, trim(cheque_no) AS cheque_no, nullif(trim(bank), '') AS bank, trim(party) AS party,
  nullif(trim(paying), '') AS paying, date, due_date, amount, upper(trim(status)) AS status, nullif(trim(account), '') AS account,
  nullif(trim(deposited_on), '') AS deposited_on, nullif(trim(cleared_on), '') AS cleared_on, nullif(trim(bounced_on), '') AS bounced_on, nullif(trim(notes), '') AS notes,
  (SELECT id FROM Customer WHERE name = trim(rows_in.party)) AS customerId,
  (SELECT id FROM Supplier WHERE name = trim(rows_in.party)) AS supplierId,
  (SELECT id FROM Invoice WHERE number = trim(rows_in.paying)) AS invoiceId,
  (SELECT id FROM Shipment WHERE ref = trim(rows_in.paying)) AS shipmentId,
  (SELECT id FROM MoneyAccount WHERE name = trim(rows_in.account)) AS accountId
FROM rows_in;
CREATE TEMP TABLE ms AS SELECT n,
  CAST(strftime('%s', date) AS INTEGER) * 1000 AS date, CAST(strftime('%s', due_date) AS INTEGER) * 1000 AS due,
  CAST(strftime('%s', deposited_on) AS INTEGER) * 1000 AS dep, CAST(strftime('%s', cleared_on) AS INTEGER) * 1000 AS clr,
  CAST(strftime('%s', bounced_on) AS INTEGER) * 1000 AS bnc
FROM r;

CREATE TEMP TABLE problems(row INTEGER, problem TEXT);
INSERT INTO problems SELECT n, 'direction must be RECEIVED or ISSUED' FROM r WHERE direction IS NULL OR direction NOT IN ('RECEIVED', 'ISSUED');
INSERT INTO problems SELECT n, 'cheque number is required' FROM r WHERE cheque_no IS NULL OR cheque_no = '';
INSERT INTO problems SELECT n, 'date "' || ifnull(date, '') || '" is not a date like 2026-12-03' FROM r WHERE date IS NULL OR date(date) IS NOT date;
INSERT INTO problems SELECT n, 'due_date "' || ifnull(due_date, '') || '" is not a date like 2026-12-03' FROM r WHERE due_date IS NULL OR date(due_date) IS NOT due_date;
INSERT INTO problems SELECT n, 'deposited_on is not a date like 2026-12-03' FROM r WHERE deposited_on IS NOT NULL AND date(deposited_on) IS NOT deposited_on;
INSERT INTO problems SELECT n, 'cleared_on is not a date like 2026-12-03' FROM r WHERE cleared_on IS NOT NULL AND date(cleared_on) IS NOT cleared_on;
INSERT INTO problems SELECT n, 'bounced_on is not a date like 2026-12-03' FROM r WHERE bounced_on IS NOT NULL AND date(bounced_on) IS NOT bounced_on;
INSERT INTO problems SELECT n, 'the date on the cheque can''t be before the day it was received or written' FROM r WHERE due_date < date;
INSERT INTO problems SELECT n, 'amount must be more than 0' FROM r WHERE NOT (amount > 0);
INSERT INTO problems SELECT n, 'status must be PENDING, DEPOSITED, CLEARED or BOUNCED' FROM r WHERE status IS NULL OR status NOT IN ('PENDING', 'DEPOSITED', 'CLEARED', 'BOUNCED');
INSERT INTO problems SELECT n, 'no customer named "' || ifnull(party, '') || '"' FROM r WHERE direction = 'RECEIVED' AND customerId IS NULL;
INSERT INTO problems SELECT n, 'no supplier named "' || ifnull(party, '') || '"' FROM r WHERE direction = 'ISSUED' AND supplierId IS NULL;
INSERT INTO problems SELECT n, 'no invoice numbered ' || paying FROM r WHERE direction = 'RECEIVED' AND paying IS NOT NULL AND invoiceId IS NULL;
INSERT INTO problems SELECT n, 'invoice ' || paying || ' is for a different customer, or isn''t posted' FROM r JOIN Invoice i ON i.id = r.invoiceId WHERE r.direction = 'RECEIVED' AND (i.customerId IS NOT r.customerId OR i.status <> 'POSTED');
INSERT INTO problems SELECT n, 'no shipment ' || paying FROM r WHERE direction = 'ISSUED' AND paying IS NOT NULL AND shipmentId IS NULL;
INSERT INTO problems SELECT n, paying || ' is from a different supplier, or is billed in a foreign currency (pay it by bank transfer)' FROM r JOIN Shipment s ON s.id = r.shipmentId WHERE r.direction = 'ISSUED' AND (s.supplierId IS NOT r.supplierId OR s.currency <> 'EGP');
INSERT INTO problems SELECT n, 'no bank account named "' || account || '"' FROM r WHERE account IS NOT NULL AND accountId IS NULL;
INSERT INTO problems SELECT n, account || ' is not in use, or doesn''t hold EGP' FROM r JOIN MoneyAccount m ON m.id = r.accountId WHERE NOT m.active OR m.currency <> 'EGP';
INSERT INTO problems SELECT n, 'an issued cheque needs the bank account it is drawn on' FROM r WHERE direction = 'ISSUED' AND accountId IS NULL;
INSERT INTO problems SELECT n, 'a deposited or cleared cheque from a customer needs the account it went into' FROM r WHERE direction = 'RECEIVED' AND status IN ('DEPOSITED', 'CLEARED') AND accountId IS NULL;
INSERT INTO problems SELECT n, 'a pending cheque from a customer has no account yet: put NULL' FROM r WHERE direction = 'RECEIVED' AND status = 'PENDING' AND account IS NOT NULL;
INSERT INTO problems SELECT n, 'an issued cheque is CLEARED when cashed, never DEPOSITED' FROM r WHERE direction = 'ISSUED' AND status = 'DEPOSITED';
INSERT INTO problems SELECT n, 'deposited_on is needed for a DEPOSITED or CLEARED cheque from a customer' FROM r WHERE direction = 'RECEIVED' AND status IN ('DEPOSITED', 'CLEARED') AND deposited_on IS NULL;
INSERT INTO problems SELECT n, 'deposited_on only goes with a cheque from a customer that was handed to the bank' FROM r WHERE deposited_on IS NOT NULL AND (direction = 'ISSUED' OR status = 'PENDING');
INSERT INTO problems SELECT n, 'cleared_on is needed for CLEARED, and only for it' FROM r WHERE (status = 'CLEARED') <> (cleared_on IS NOT NULL);
INSERT INTO problems SELECT n, 'bounced_on is needed for BOUNCED, and only for it' FROM r WHERE (status = 'BOUNCED') <> (bounced_on IS NOT NULL);
INSERT INTO problems SELECT n, 'deposited, cleared or bounced before the day it was received or written' FROM r WHERE deposited_on < date OR cleared_on < date OR bounced_on < date;
INSERT INTO problems SELECT n, 'a cheque can''t clear before it was deposited' FROM r WHERE cleared_on < deposited_on;
INSERT INTO problems SELECT n, 'bounced before it was deposited' FROM r WHERE bounced_on < deposited_on;

SELECT * FROM problems;
CREATE TEMP TABLE guard(n INTEGER CONSTRAINT "There are problems with the rows: they are listed above. Nothing was saved." CHECK (n = 0));
INSERT INTO guard SELECT count(*) FROM problems;

CREATE TEMP TABLE now_ms AS SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS t;
CREATE TEMP TABLE q(n INTEGER);
CREATE TEMP TRIGGER add_row AFTER INSERT ON q
BEGIN
  INSERT INTO Counter(key, value) SELECT 'CHQ-' || substr(date, 1, 4), 0 FROM r WHERE n = NEW.n ON CONFLICT(key) DO NOTHING;
  UPDATE Counter SET value = value + 1 WHERE key = (SELECT 'CHQ-' || substr(date, 1, 4) FROM r WHERE n = NEW.n);
  INSERT INTO Cheque(number, direction, chequeNo, bank, customerId, supplierId, invoiceId, shipmentId, date, dueDate, amount, status, accountId, depositedOn, clearedOn, bouncedOn, notes, createdAt)
    SELECT printf('%s-%04d', c.key, c.value), r.direction, r.cheque_no,
      CASE WHEN r.direction = 'ISSUED' THEN coalesce(r.bank, (SELECT name FROM MoneyAccount WHERE id = r.accountId)) ELSE r.bank END,
      CASE WHEN r.direction = 'RECEIVED' THEN r.customerId END, CASE WHEN r.direction = 'ISSUED' THEN r.supplierId END,
      CASE WHEN r.direction = 'RECEIVED' THEN r.invoiceId END, CASE WHEN r.direction = 'ISSUED' THEN r.shipmentId END,
      m.date, m.due, round(r.amount, 2), r.status, r.accountId, m.dep, m.clr, m.bnc, r.notes, (SELECT t FROM now_ms) + r.n
    FROM r JOIN ms m ON m.n = r.n JOIN Counter c ON c.key = 'CHQ-' || substr(r.date, 1, 4) WHERE r.n = NEW.n;
END;
INSERT INTO q SELECT r.n FROM r JOIN ms m ON m.n = r.n ORDER BY m.date, r.n;

SELECT c.number, c.direction, c.chequeNo, date(c.date / 1000, 'unixepoch') AS date, date(c.dueDate / 1000, 'unixepoch') AS due, c.amount, c.status
FROM Cheque c WHERE c.createdAt > (SELECT t FROM now_ms) ORDER BY c.date, c.number;

COMMIT;
