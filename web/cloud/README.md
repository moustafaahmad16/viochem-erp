# VIOCHEM online (Railway)

The same server as the Windows app, run on [Railway](https://railway.com) so it can be opened from
anywhere while the office computer is off. Data is a SQLite file on a Railway volume, exactly like
the app's `viochem.db`, so a backup from either one restores into the other.

What runs it:

- `railway.json` (repository root): build with the root `Dockerfile`, check `/api/health`, restart always.
- `Dockerfile` (repository root, so Railway never guesses Python from `pyproject.toml`): builds the server with the SQLite Prisma client, like `desktop/prepare.mjs`.
- `web/cloud/start.mjs`: the start command. Uses the volume (`RAILWAY_VOLUME_MOUNT_PATH`) as the data
  folder and refuses to start without one, puts an uploaded backup in place, keeps a session key on the
  volume if `SESSION_SECRET` isn't set, and sets `VIOCHEM_CLOUD=1`.

`VIOCHEM_CLOUD` changes only this: no first-run page (the first admin comes from `ADMIN_EMAIL` and
`ADMIN_PASSWORD`, only while there are no users), the sign-in cookie is https-only, no Wi-Fi sharing
or Google Drive folder, and Settings → Sharing and backups downloads and restores backups instead.
Daily backups go to `backups/` on the volume, and each is also uploaded to a storage bucket outside
Railway when `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID` and
`BACKUP_S3_SECRET_ACCESS_KEY` are set (Cloudflare R2 or any S3-compatible storage; `BACKUP_S3_REGION`
defaults to `auto`). The bucket keeps the last 14 days and one a month for a year, like the app's
Drive folder, and the dashboard turns red after 2 days without a copy. The Windows app is unchanged.

### Off-site bucket on Cloudflare R2 (free up to 10 GB)

1. Cloudflare dashboard → R2 → Create bucket, e.g. `viochem-backups`.
2. R2 → Manage API tokens → Create API token, permission Object Read & Write, only that bucket.
3. Copy the S3 endpoint (`https://<account id>.r2.cloudflarestorage.com`), the access key ID and the
   secret into the Railway variables above, with the bucket's name. Railway redeploys and uploads at once.

## Setting it up

1. Railway: New Project → Deploy from GitHub repo → `viochem-erp`. Leave Root Directory empty.
2. Right-click the service → Attach volume, mount path `/data`.
3. Variables: `ADMIN_EMAIL`, `ADMIN_PASSWORD` (8+ characters). `SESSION_SECRET` is optional.
   `ADMIN_PASSWORD` also locks Settings → Admin (errors, updates and the SQL screen). It is only the first
   admin's sign-in password while there are no users, so it can be changed to something else at any time.
4. Settings → Networking → Generate Domain, target port 8080 (the `PORT` Railway gives the service).
5. Sign in, then Settings → Sharing and backups → Restore from backup with the newest `.db` from the app.

Not available online: the e-seal signer (it needs the USB token on the office computer) and PDF
downloads (use Print, then Save as PDF). The online copy and the app are separate databases.
