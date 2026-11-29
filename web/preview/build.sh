#!/usr/bin/env bash
# Builds the online preview: every screen of the app with made-up data, saved as a website in
# English (at the top) and Arabic (under ar/), to be served from https://<user>.github.io/viochem-erp/.
# The pages are made by the Windows app's own server, with its data in a SQLite file, then saved
# by preview/snapshot.mjs. See preview/README.md.
#
#   preview/build.sh [output folder, default ../_site]
set -euo pipefail
cd "$(dirname "$0")/.."

OUT=$(realpath -m "${1:-../_site}")
BASE=${PREVIEW_BASE:-/viochem-erp}
PORT=${PREVIEW_PORT:-3100}
DATA=$(mktemp -d)/VIOCHEM
mkdir -p "$DATA"
# Times as the office sees them.
export TZ=${TZ:-Africa/Cairo}
export VIOCHEM_DATA_DIR="$DATA" DATABASE_URL="file:$DATA/viochem_demo.db" PORT
export SESSION_SECRET=${SESSION_SECRET:-$(node -e 'console.log(require("crypto").randomBytes(24).toString("hex"))')}

node scripts/sqlite-schema.mjs
npx prisma generate --schema prisma/sqlite/schema.prisma
npx tsx preview/demo-db.ts
npx tsx prisma/demo.ts

rm -rf "$OUT"
for lang in en ar; do
  if [ "$lang" = en ]; then base=$BASE; other=$BASE/ar; dest=$OUT; else base=$BASE/ar; other=$BASE; dest=$OUT/ar; fi
  rm -rf .next
  VIOCHEM_PREVIEW_BASE=$base npx next build
  VIOCHEM_PREVIEW_BASE=$base NODE_OPTIONS="--import $PWD/preview/offline.mjs" node node_modules/next/dist/bin/next start -p "$PORT" &
  server=$!
  for _ in $(seq 1 60); do curl -s -o /dev/null "http://localhost:$PORT$base" && break; sleep 1; done
  node preview/snapshot.mjs --url "http://localhost:$PORT" --base "$base" --other "$other" --lang "$lang" --out "$dest"
  kill "$server"; wait "$server" 2>/dev/null || true
done
sed "s|__BASE__|$BASE|g" preview/404.html > "$OUT/404.html"
touch "$OUT/.nojekyll"

# Back to the website's PostgreSQL client, so working on the website carries on as before.
rm -rf .next
npx prisma generate
rm -rf "$(dirname "$DATA")"
echo "Preview ready in $OUT"
