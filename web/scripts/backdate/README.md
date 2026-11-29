# Entering past transactions straight into the database

For going live: opening balances are typed in on 10 Dec 2026 as they stood on 1 Dec, and
everything that happened from 1 to 9 Dec then goes in with its real date. These files write
those records straight into the Windows app's database (`%APPDATA%\VIOCHEM\viochem.db`), the
same way the app itself would, so stock, balances, the books and every report stay right.

Every file checks all its rows first and saves nothing if anything is wrong. `run.cmd` takes a
full backup before each change.

## Do you need the database for it?

Most screens already accept a past date, so the database route is optional for these:

| Typed in the app with its real date | Needs the database (the app dates it today) |
| --- | --- |
| Invoices (the Invoice date field), credit notes, payments received and made, cheques (received, deposited, cleared), expenses, transfers, journal entries, shipments (order, arrival, charges), purchase orders | Stock count corrections, quotations, an invoice made from a quotation (until its date is changed on the draft), RFQs |

The files here do both: add records in bulk with their dates, and re-date records already in
the app. Use whichever is quicker for each batch of paperwork.

## One-time setup

1. On the main computer, download **sqlite-tools-win-x64** from https://www.sqlite.org/download.html
   (the "Precompiled Binaries for Windows" section, version 3.47 or newer). Unzip it and keep `sqlite3.exe`.
2. Copy this `backdate` folder to the main computer, for example to `C:\VIOCHEM-backdate`, and put
   `sqlite3.exe` in it.
3. Edit the `.sql` files in Notepad. Each has one **FILL IN** part at the top; nothing below it changes.
   Text goes in single quotes (`'Acme'`), an apostrophe inside text is doubled (`'Ahmed''s'`), an empty
   value is `NULL`, dates are written `'2026-12-03'`. Names must be exactly as in the app.

## Running a file

1. Close VIOCHEM on the main computer (File, Quit). Phones and other computers lose it until it's open again.
2. Open a Command Prompt in the folder and run, for example:

   ```
   cd C:\VIOCHEM-backdate
   run.cmd add-invoices.sql
   ```

3. It saves a backup to `Documents\VIOCHEM Backups\before-add-invoices-<date-time>.db`, then runs the file.
   - **STOPPED**: nothing was saved. The rows with problems are listed; fix them and run it again.
   - **Done**: it lists what was added. Run `run.cmd check.sql`, then open VIOCHEM and look.
4. To undo a run: in VIOCHEM, File, Restore from backup, and choose its `before-…` file.

**Rehearse first on a copy.** Copy `viochem.db` somewhere, then in the same Command Prompt
`set VIOCHEM_DB=C:\copy\viochem.db` before `run.cmd`. Every run then uses the copy, and it can be
opened in the app by restoring it on a spare computer.

## Go-live, in order

1. **Before 10 Dec:** take a backup (Settings, Sharing and backups, or `run.cmd` any file) and
   rehearse the steps below on a copy with a few real documents.
2. **10 Dec, opening data as of 1 Dec**, in the app or by Excel import:
   - Products, customers and suppliers. Give opening balances the date **2026-12-01** (the import
     templates have a column for it; the stock template's "As of date" too).
   - Opening stock by batch, with expiry dates and cost per kg.
   - Bank accounts and cash boxes with their opening balances and date.
   - Shipments still on the way: enter them as shipments. Leave them **out** of the supplier's opening
     balance, or the supplier is owed twice.
   - Cheques in hand or written and not yet cashed: enter each as a cheque (`add-cheques.sql`,
     with the day it was received or written). Leave them **in** the customer's or supplier's opening
     balance (what was owed before counting those cheques), because recording the cheque settles that.
3. `run.cmd check.sql`, then `run.cmd set-opening-date.sql`. It dates every opening balance and opening
   batch on 1 Dec, whatever day it was typed in, so 1–9 Dec documents come after it.
   Run it before anything dated 1–9 Dec goes in.
4. **1 to 9 Dec**, from the paperwork:
   1. Shipments that arrived: in the app, with their real arrival date (stock can't be sold before it).
   2. Invoices: `add-invoices.sql`. Rows can be in any order; they are posted oldest first.
   3. Credit notes: in the app, with their date.
   4. Payments received, cheques, payments made, expenses, transfers, journal entries: the `add-…` files.
      Payments that name an invoice go in after the invoice.
   5. Anything the app dated today (a stock count, a quotation): `redate.sql`.
5. `run.cmd check.sql`. Every **PROBLEMS** list must be empty. Then compare with the old records for
   9 Dec: stock per product, each customer's and supplier's balance, each bank and cash balance.
6. Start using the app for 10 Dec onwards. Doing the past invoices first keeps invoice numbers in
   date order.

## The files

| File | What it does |
| --- | --- |
| `check.sql` | Reads only. Problems with stock, dates and numbering; opening balances and their dates; a count per day; the names to use for accounts and expense categories; transfer ids. |
| `set-opening-date.sql` | Dates all opening balances and opening stock on one day (1 Dec). |
| `add-invoices.sql` | Posted sales invoices: takes stock on the invoice date, earliest expiry first or the batch named, numbers them, sets the due date. Keeps a number already given on paper, and an ETA UUID if it was sent from the ETA portal. |
| `add-customer-payments.sql` | Money received, cash or bank transfer. |
| `add-supplier-payments.sql` | Money paid, in any currency, with the exchange rate. |
| `add-cheques.sql` | Cheques received or written, with where they got to: pending, deposited, cleared, bounced. |
| `add-expenses.sql` | Running costs by category, with VAT. |
| `add-transfers.sql` | Money moved between VIOCHEM's own accounts. |
| `add-journals.sql` | Manual journal entries (capital, loans, VAT settlement). |
| `redate.sql` | Changes the date of documents already in the app, with their stock movements, due dates and batches. Refuses anything that would sell stock before it arrived or after it expired, or a document the Tax Authority already has. |
| `check-stock.sql` | Reads only. One product's batches and whether each could be sold on a given day. |

## Good to know

- **Invoice numbers.** Taxed invoices without a number continue from the last one, or from the start
  number under Settings, Invoices. If the past invoices already have numbers on paper, put them in the
  `number` column, and set the start number past the highest one so new invoices don't clash.
- **E-invoices.** An invoice already sent from the ETA portal gets its UUID in `eta_uuid`, so the app
  never sends it again. The others can be sent from the app afterwards, as usual. The Tax Authority may
  refuse invoices dated too far back, so send the oldest one first and see.
- **Credit limits** aren't checked here, unlike on the invoice screen.
- These files are for the Windows app's database only, not the website's.
