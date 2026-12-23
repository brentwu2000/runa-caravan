# syntax=docker/dockerfile:1
# Rune Caravan game server image (ROADMAP M13). Build from the repository root:
#
#   docker build -f apps/server/Dockerfile -t rune-server .
#
# NOT BUILT YET: the development machine has no Docker. Build and smoke-test it before the
# first deployment (docs/ops/DEPLOY_OPTIONS.md).
#
# The server runs its TypeScript sources through tsx (as `pnpm --filter @rune/server start`
# does) and reads packages/core/data at runtime, so the image keeps the workspace layout.
# Migrations are a separate step with the same image (never at server start):
#
#   docker run --rm -e DATABASE_URL=... rune-server ./node_modules/.bin/prisma migrate deploy
#
# Configuration comes only from environment variables (CLAUDE.md rule 7; .env.example).

ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-bookworm-slim AS deps
ENV CI=true
RUN npm install -g pnpm@10.18.2
WORKDIR /app
# manifests first, so dependency layers are cached until the lockfile changes
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY apps/server/package.json apps/server/prisma.config.ts apps/server/tsconfig.json apps/server/
# postinstall runs `prisma generate`, which needs the schema
COPY apps/server/prisma apps/server/prisma
# server + its workspace deps only (no root dev tools); the server's dev dependencies stay:
# tsx runs the sources, the prisma CLI runs `migrate deploy`
RUN pnpm install --frozen-lockfile --filter @rune/server...

FROM deps AS runtime
COPY packages/core/src packages/core/src
COPY packages/core/data packages/core/data
# display names may not contain IP-blocklist terms (services/displayName.ts reads it)
COPY tools/ip_blocklist.txt tools/ip_blocklist.txt
COPY apps/server/src apps/server/src
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000
WORKDIR /app/apps/server
# non-root: the node image's `node` user (files stay root-owned and read-only to it)
USER node
EXPOSE 3000
# liveness only; orchestrators should route traffic on GET /readyz (DB + Redis)
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
# SIGTERM -> graceful shutdown (src/shutdown.ts); give it SHUTDOWN_TIMEOUT_MS (15 s) + margin
STOPSIGNAL SIGTERM
CMD ["node", "--import", "tsx", "src/main.ts"]
