# syntax=docker/dockerfile:1

# Web image. Build context is the repository root:
#   docker build -f apps/web/Dockerfile -t hakerl-web .
ARG NODE_IMAGE=node:26-alpine
ARG NGINX_IMAGE=nginxinc/nginx-unprivileged:1.30-alpine

# ---- build: compile the static files with Node.js ----------------------------
FROM ${NODE_IMAGE} AS build
# Optional, only for builds behind a TLS-inspecting proxy:
#   --secret id=extra_ca,src=ca.pem --build-arg NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca
ARG NODE_EXTRA_CA_CERTS
ENV CI=true
WORKDIR /repo

# Corepack is not bundled with Node.js 25+, so npm installs pnpm. The version is
# read from "packageManager" in the root package.json (single source of truth).
RUN --mount=type=bind,source=package.json,target=/tmp/package.json \
    --mount=type=cache,id=npm-cache,target=/root/.npm \
    --mount=type=secret,id=extra_ca \
    npm install --global --no-audit --no-fund --no-update-notifier \
      "$(node -p "require('/tmp/package.json').packageManager.split('+')[0]")"

# Manifests first: this layer is rebuilt only when dependencies change.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/extension/package.json apps/extension/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    --mount=type=secret,id=extra_ca \
    pnpm install --store-dir /pnpm/store --frozen-lockfile --filter "@hakerl/web..."

COPY tsconfig.base.json ./
COPY design/tokens.json design/
COPY packages/shared packages/shared
COPY apps/extension apps/extension
COPY apps/web apps/web
# Vite reads @hakerl/shared from its TypeScript sources, so only the web package is built,
# after the browser extension (F7), whose ZIP files the web build puts under /erweiterung/.
RUN pnpm --filter "@hakerl/extension" run build && pnpm --filter "@hakerl/web" run build

# ---- runtime: nginx as non-root user (uid 101) on port 8080 ------------------
FROM ${NGINX_IMAGE} AS runtime
# The image entrypoint renders /etc/nginx/templates/*.template with these values.
ENV API_UPSTREAM=api:3000 \
    CLIENT_MAX_BODY_SIZE=25m \
    NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1 \
    NGINX_ENVSUBST_FILTER="^(API_UPSTREAM|CLIENT_MAX_BODY_SIZE|NGINX_LOCAL_RESOLVERS)$"

COPY apps/web/nginx/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY apps/web/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=2s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
