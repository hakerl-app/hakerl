# syntax=docker/dockerfile:1

# API image. Build context is the repository root:
#   docker build -f apps/api/Dockerfile -t hakerl-api .
#
# Alpine (musl) is fine here: Prisma downloads a musl schema engine, and pnpm,
# TypeScript 7 and Node.js publish musl binaries.
ARG NODE_IMAGE=node:26-alpine

# ---- base: Node.js + pnpm, shared by the build and the runtime stage ---------
FROM ${NODE_IMAGE} AS base
# Optional, only for builds behind a TLS-inspecting proxy:
#   --secret id=extra_ca,src=ca.pem --build-arg NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca
ARG NODE_EXTRA_CA_CERTS
# Corepack is not bundled with Node.js 25+, so npm installs pnpm. The version is
# read from "packageManager" in the root package.json (single source of truth).
RUN --mount=type=bind,source=package.json,target=/tmp/package.json \
    --mount=type=cache,id=npm-cache,target=/root/.npm \
    --mount=type=secret,id=extra_ca \
    npm install --global --no-audit --no-fund --no-update-notifier \
      "$(node -p "require('/tmp/package.json').packageManager.split('+')[0]")"

# ---- build: install, compile, then cut a production-only deployment ----------
FROM base AS build
ARG NODE_EXTRA_CA_CERTS
ENV CI=true \
    CHECKPOINT_DISABLE=1
WORKDIR /repo

# Manifests first: this layer is rebuilt only when dependencies change.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    --mount=type=secret,id=extra_ca \
    pnpm install --store-dir /pnpm/store --frozen-lockfile --filter "@hakerl/api..."

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter "@hakerl/api..." run build

# "pnpm deploy" copies the package ("files" in package.json), its workspace
# dependencies and the production node_modules into one self-contained folder.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    --mount=type=secret,id=extra_ca \
    pnpm deploy --legacy --store-dir /pnpm/store --filter "@hakerl/api" --prod /prod/api

# ---- runtime -------------------------------------------------------------------
FROM base AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    CHECKPOINT_DISABLE=1 \
    PRISMA_HIDE_UPDATE_MESSAGE=1 \
    ATTACHMENTS_DIR=/data/attachments
WORKDIR /app

# Code stays owned by root: the app user can read but not change it.
COPY --from=build /prod/api ./
COPY --chmod=755 apps/api/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

# Files attached to tasks. A volume mounted here starts with this owner, so the app can write.
RUN mkdir -p /data/attachments && chown node:node /data/attachments
VOLUME /data/attachments

USER node
EXPOSE 3000

# 127.0.0.1 on purpose: "localhost" may resolve to ::1 while the server listens on IPv4.
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --start-interval=2s --retries=3 \
    CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/api/health" || exit 1

# The entrypoint applies pending database migrations, then starts the command.
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "--enable-source-maps", "dist/main.js"]
