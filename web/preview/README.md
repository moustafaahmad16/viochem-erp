# Online preview

Every screen of VIOCHEM with made-up data, as a website anyone can open in a browser without
installing anything: **https://moustafaahmad16.github.io/viochem-erp/** (Arabic under `/ar/`).
It is rebuilt from `main` after every merge by the *Online preview* workflow, so it always shows
the latest version.

It holds no real data. The pages are made by the Windows app's own server running on a fresh SQLite
file filled by `prisma/demo.ts` (a year of trading with made-up suppliers, customers and products),
then saved as files. So:

- **Everything can be looked at**: dashboard, lists, filters, tabs, documents, reports, settings,
  the printed invoice, in English and Arabic (the language button switches between the two).
- **Nothing can be saved**: forms show a note instead of saving, and buttons that ask the server for
  something (movements pop-up, price history, Excel and PDF downloads, sending e-invoices) don't work.
- **A few of each kind of record** are kept (10 invoices, 10 shipments…), not all 450 invoices; a link
  to one that wasn't kept opens a "not in the preview" page.

## Turning it on (once)

In the repository on GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
Then run the *Online preview* workflow once from the Actions tab, or merge anything into `main`.

## Building it on a computer

```bash
cd web
npm ci
preview/build.sh ../_site     # about 3 minutes
```

The files are in `_site/`. They expect to be served from `/viochem-erp/`; to look at them, serve the
folder that holds `_site` renamed to `viochem-erp`, or set `PREVIEW_BASE` to another folder name.

## How it works

- `preview/build.sh` makes the data folder (`preview/demo-db.ts`, then `prisma/demo.ts`), and for each
  language builds the app with `VIOCHEM_PREVIEW_BASE` set (so its links start with `/viochem-erp` or
  `/viochem-erp/ar`), starts it and runs the snapshot.
- `preview/snapshot.mjs` signs in as the admin, follows every link from the dashboard and saves each
  page as it came from the server, with the app's scripts, so menus, tabs and pop-ups still work.
  Pages with a query (`?tab=movements`, `?status=DRAFT`) are saved under `__q/` and opened from there.
- `preview/shim.js` is loaded first on each page: it stops forms, switches language, and shows the
  "Preview with made-up data" badge.
- `preview/offline.mjs` answers for the made-up online inbox of the sales reps, so that screen shows
  it set up.
