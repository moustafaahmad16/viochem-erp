# VIOCHEM

Imports, stock by lot, sales invoices and margins for VIOCHEM, an importer of aroma chemicals in Egypt.

## What it does

- **Import shipments**: products and prices in the supplier's currency, the exchange rate, and every charge (freight, duty, clearance). Receiving a shipment turns each product into a lot with its real landed cost per kg.
- **Late bills**: adding or changing a charge after the goods arrived re-costs the lots and every sale already made from them.
- **Stock by lot**: expiry dates, supplier batch numbers, full history, stock count corrections, opening stock.
- **Delivery notes (إذن تسليم)**: made from a quotation the customer accepted, numbered DN-2026-0001, printed bilingual with signature boxes and no prices. The invoice is made from the delivery note and carries its number. Until then its products stay reserved.
- **Sales invoices**: draft, post, cancel. Posting takes stock earliest-expiry first (or a chosen lot) and won't sell stock that isn't there on that date. Bilingual printed tax invoice.
- **Payments**: what each customer owes and what is owed to each supplier, by how late it is; payments received and paid; running statements and a printable bilingual customer statement.
- **Customer and supplier at once (مقاصة)**: a company VIOCHEM both sells to and buys from keeps its customer record and its supplier record, linked to each other from either page ("Also a supplier?"). Both balances then show together with the net, and "Offset balances" sets part of what they owe against what VIOCHEM owes them, numbered OFS-2026-0001. Nothing is ever offset on its own: only the amount someone enters and saves, and never more than either side owes that day. No money moves; it shows on both statements, and in the books debits suppliers (2110) and credits customers (1210). A foreign currency supplier balance is offset at the rate entered, and the difference from its booked rate goes to exchange differences. Deleting an offset (undo money entries) puts both balances back.
- **Accounting**: bank accounts and cash boxes with balances from every payment, charge, expense and transfer; expenses by category; profit and loss by month.
- **Customs brokers' advances (1450)**: money sent ahead to a broker is a journal entry (debit their sub-account under 1450, credit the bank or cash). A shipment cost the broker paid is then entered with "Paid from" set to that sub-account, which lists what each broker still holds: it comes off the advance, not off the bank again. Costs from an advance are in EGP. Paying more than the broker holds is allowed with a warning; below zero means VIOCHEM owes the broker. The sub-account's page in the chart of accounts is the broker's statement.
- **Profits tax at customs (أ.ت.ص, 1460)**: the shipment cost "Commercial and industrial profits tax" debits 1460 Withholding tax (commercial and industrial profits), a current asset, and credits whatever paid it (bank, cash or a broker's advance). Like import VAT it stays out of the goods' cost. Each cost type on a shipment has an "i" that explains it and the entry it makes.
- **E-invoicing**: sends posted invoices to the Egyptian Tax Authority and keeps the result on the invoice.
- **Excel import**: products, suppliers, customers (with opening balances) and opening stock, from downloadable templates. A file with any problem saves nothing.
- **Printing**: every printed document and report is A4 portrait. In the lists of invoices, quotations, delivery notes, purchase orders, credit notes and customers (statements), tick several to print them together, or download them as one PDF or as a PDF each in a zip. PDF downloads are made by the Windows app, or by a Chromium through Playwright on a server that has one (`PDF_CHROMIUM_PATH`); elsewhere, Print and Save as PDF still gives one file.
- **Reports**: profit and loss; margin by product, customer, shipment or lot; expiring lots; dashboard.
- **Lists**: every list shows 50 rows a page with the pages under it, and has a search box: by customer or supplier name (in either Arabic spelling) and by document number (invoice, quotation, delivery note, shipment, cheque and so on). Filters and the search are kept when moving between pages.
- **Roles and permissions** (Settings → Users → Roles and permissions, admins only): besides Admin (everything) and Staff (everything but changing the accounting books, and no settings), an admin makes custom roles, such as Sales or Warehouse, and ticks for each page whether the role can open it and whether it can change things there, plus two special steps (post past stock and credit limits; undo money entries). Each user gets one role on the Users page. Pages a role doesn't open drop out of the menu, the "+ New" list, Find anything and the dashboard, and show "No access" if typed in; pages it may only open show their forms locked. Every action that changes something checks the permission on the server too. Users, settings and the admin page stay for admins only. The rules are in `src/lib/permissions.ts`.
- **Admin page** (Settings → Admin, admins only, and locked with its own password: the `ADMIN_PASSWORD` variable, or the admin's own password where it isn't set, as on the Windows app; it stays open an hour and slows down after 5 wrong tries): every error the server or a browser met; a check of the database (file not damaged, every table and column the system uses present, database changes applied, no record pointing at a deleted one, a real test save, last backup, off-site copy and disk space); grouped so a repeat only counts up; updates (the version running, each start and update, database changes, and the latest changes merged on GitHub with whether each is live yet); and a SQL screen. SQL reads by default, inside a transaction that is always rolled back. Changing data needs Allow changes and the admin page password again, makes a full backup first (online and in the Windows app only), and undoes the whole run if any statement fails. Every query, and every wrong password, is kept in the SQL history, which can't be changed from that screen. Commands that reach outside the database (ATTACH, VACUUM INTO, COPY, file functions) and settings PRAGMAs never run.
- **Business type (industry templates)**: one system for any trade. Each company runs it on its own database, and its template is chosen once, when its system is created: on the Windows app's first start (with the first admin), or online with the `INDUSTRY` variable (`chemicals` or `electrical`) on the first deploy. There is no screen to change it afterwards, so nobody inside a company can. **Chemicals** (VIOCHEM's, and the default) keeps CAS numbers, hazard class, kg and expiry dates. **Electrical supplies trading** has brand, model or part number and ratings instead, counts in pieces, metres, rolls, boxes or sets, uses EL- product codes and hides expiring batches. The template sets the product form, the line under a product's name on lists, pickers and printed documents, what search finds products by, and the sign-in page's tagline. A new trade is one entry in `src/lib/industry.ts`.
- **New companies (owner page, `/owner`)**: only on the owner's own system, the one whose server has `OWNER_PASSWORD` (12+ characters); VIOCHEM and every company made from it go without, so to them the page doesn't exist. It opens with that password alone, for an hour. It lists every company made and makes a new one **online** in one go: company name, trading name, logo, business type, web address name and first admin. That runs `CREATE DATABASE` on the owner's PostgreSQL server (`OWNER_DATABASE_URL`, a direct connection allowed to create databases), then a Vercel project from this repository with the new database and the company's details as variables (`VERCEL_TOKEN`, and `VERCEL_TEAM_ID` for a team), and its first deployment from `main`. Its build applies the database changes and `prisma/seed.mjs` stamps the system with the company and creates its first admin. A failure halfway takes both away again. Every merge to `main` then updates every copy. A company on **Windows** is set up on its own first start (company name, logo, business type, first admin); the page has the steps and keeps it in the list. Each company's name and logo show in the menu, the browser tab, the sign-in page and printed documents (`/company-logo`); VIOCHEM keeps `public/logo.png`, and a company with no logo shows its name.
- **Dates** are stored as calendar days and always shown as `08 Oct 2026`, so day and month can't be swapped.

## Online preview

Every screen with made-up data, rebuilt after every merge to `main`, to look at in a browser without
installing anything: https://moustafaahmad16.github.io/viochem-erp/ (see `preview/README.md`).

## Run it locally

Needs Node 22 and PostgreSQL.

```bash
cp .env.example .env   # then edit the values
npm install
npx prisma migrate deploy
npm run db:seed        # creates the first admin from ADMIN_EMAIL / ADMIN_PASSWORD
npm run dev
```

## Tests

```bash
npm test
```

Unit tests cover costing, lot picking, VAT and dates. Integration tests run the import-to-sale flow against a separate database (`viochem_test`, or `TEST_DATABASE_URL`), which is emptied first.

## Deploy

The `Dockerfile` builds a production image. On start it applies database migrations and creates the first admin user if there are none. Set:

| Variable | What |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `SESSION_SECRET` | Random text, at least 32 characters |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | First admin user (only used when there are no users) |
| `INDUSTRY` | A new company's business type, `chemicals` (the default) or `electrical`. Only read with the first admin, so it never changes later |

### Railway (the Windows app's data, online)

To open VIOCHEM from anywhere without the office computer, the same server can run on Railway with
its SQLite file on a volume. See [`cloud/README.md`](cloud/README.md).

### Vercel and Neon

Import the repository in Vercel with **Root Directory** set to `web`, and add the variables above. Use Neon's connection string with connection pooling turned off. Each deploy applies migrations and creates the first admin if needed (see `vercel.json`).

## Windows app

The same system also comes as a Windows app that keeps all its data on one computer, with no
internet needed except to send e-invoices. It lives in `desktop/` and runs this server inside
an Electron window, with the data in a SQLite file instead of PostgreSQL.

- **Install**: download `VIOCHEM-Setup` from the latest run of the *Windows app* workflow (or a
  `desktop-v*` release) and run it on the computer that will hold the data. It isn't code-signed
  yet, so Windows asks once: choose More info, then Run anyway. The first start asks for the first admin.
- **Data**: `%APPDATA%\VIOCHEM\viochem.db`, with everything and all its history. Nothing is ever archived away.
- **Other devices**: any computer or phone on the same Wi-Fi opens `http://viochem.local:3000`
  (http, not https) and signs in with its own user. The app answers for that name itself on whatever
  network the computer is on, so it follows the computer from router to router with no restart. Some
  Android phones and guest Wi-Fi networks don't look up `.local` names: there, scan the QR code or use
  the number address under Settings → Sharing and backups. The installer allows this through the
  Windows firewall. It works while the app is open on the main computer.
- **Backups**: a full copy once a day and before every update, to `Documents\VIOCHEM Backups`
  or a folder chosen in the app; the newest 30 are kept. File → Restore from backup puts one back,
  saving the current data first.
- **Off-site copy**: under Settings → Sharing and backups, pick a Google Drive or OneDrive folder on the
  computer (the app lists the ones it finds). Each daily backup is then also copied there, and the Drive
  or OneDrive app uploads it. The last 14 days and one backup a month for a year are kept. The dashboard
  shows when the last copy was made, and turns red if there has been none for 2 days or the folder is gone.
  To restore on a new computer, install VIOCHEM, sign in to the same Drive, and use File → Restore from backup.
- **E-invoicing**: the client ID and secret are entered under Settings → E-invoice. The app runs the
  e-seal signer itself (E-invoice → Start e-seal signer), so invoices sent from any device are signed
  with the token plugged into the main computer.

- **Sales reps outside the office**: under Settings → Sales reps outside, each rep gets a personal link to
  open on any phone, anywhere, and send a customer request (customer, products, quantities, notes). Requests wait
  in a small online inbox, a free Cloudflare Worker (`inbox/viochem-inbox.js`), and the app collects them every
  2 minutes while it is open; they show under Customer requests marked with the rep's name. The app itself is
  never reachable from the internet: it only calls out to the inbox. The form shows customer and product names,
  never prices or stock. A customer typed in that isn't on file is added. The settings page lists the one-time
  Cloudflare setup (a worker, a D1 database bound as `DB`, and the key from the page as the `INBOX_KEY` secret).

Build it on Windows with `cd desktop && npm ci && npm run dist`; the installer lands in `desktop/dist`.
`npm start` in `desktop/` runs it without installing, after `node prepare.mjs`.

### Changing the database

The website and the app share `prisma/schema.prisma`. After changing it, add the PostgreSQL migration
as usual (`npx prisma migrate dev`), and the SQLite one beside it:

```bash
node scripts/sqlite-schema.mjs
npx prisma migrate diff --from-migrations prisma/sqlite/migrations --to-schema-datamodel prisma/sqlite/schema.prisma \
  --shadow-database-url file:./shadow.db --script > prisma/sqlite/migrations/<timestamp>_<name>/migration.sql
node scripts/sqlite-schema.mjs --check
```

Tests run against SQLite with `TEST_DATABASE_URL=file:./viochem_test.db npm test`, after
`npx prisma generate --schema prisma/sqlite/schema.prisma` (and `npx prisma generate` to go back).

## E-invoicing (Egyptian Tax Authority)

1. Register the system on the ETA portal (ERP system registration) and add its client ID and secret to Vercel as `ETA_CLIENT_ID` and `ETA_CLIENT_SECRET`. Set `ETA_ENVIRONMENT` to `preprod` to test or `production` for real invoices, then redeploy.
2. As an admin, open **Settings → E-invoice** and enter the tax registration number, activity code, branch and address exactly as registered with ETA. **Test the login** checks the credentials.
3. Give every product its **ETA item code** and every company customer a tax registration number and address (governorate, city, street, building). Both can come in through the Excel import.
4. Test in pre-production with document version **0.9**, which needs no signature.
5. Real invoices use version **1.0** and must be signed with VIOCHEM's e-seal USB token. Run a small signing service on the PC holding the token and set `ETA_SIGNER_URL` (and `ETA_SIGNER_TOKEN` if it has a password). It receives `{"serialized": "..."}` and returns `{"signature": "<base64 CAdES-BES>"}`.

A posted invoice shows an **E-invoice** card listing anything missing, a **Send to ETA** button, and the result: the ETA link when accepted, or the reasons when refused. Cancelling a sent invoice cancels it at ETA too.
