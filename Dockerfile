# VIOCHEM online on Railway (see web/cloud/README.md). The same server as the Windows app: data in a
# SQLite file, here on a Railway volume. It sits at the repository root so Railway always builds with
# it (otherwise Railway guesses from pyproject.toml and tries to run the Python add-on), and paths
# start with web/. The website's Dockerfile (web/Dockerfile, PostgreSQL) is separate and unchanged.
FROM node:22-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY web/package.json web/package-lock.json ./
COPY web/prisma ./prisma
RUN npm ci
COPY web/ .
# The Prisma client for SQLite, as desktop/prepare.mjs does for the Windows app.
RUN node scripts/sqlite-schema.mjs && npx prisma generate --schema prisma/sqlite/schema.prisma
# The build reads no data, but Prisma wants a database address to be set.
RUN VIOCHEM_STANDALONE=1 DATABASE_URL=file:./build.db npx next build

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/prisma/sqlite/migrations ./prisma/sqlite/migrations
COPY --from=build /app/signer ./signer
COPY --from=build /app/inbox ./inbox
# The query engine, in case the build's file tracing missed it.
COPY --from=build /app/node_modules/.prisma/client ./node_modules/.prisma/client
COPY --from=build /app/cloud/start.mjs ./cloud-start.mjs
EXPOSE 3000
CMD ["node", "cloud-start.mjs"]
