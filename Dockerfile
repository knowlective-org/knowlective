# Production image: one container runs the Next.js app and the collaboration
# WebSocket (/collab) on one port, like `pnpm start`. See the README section on running in production.
#
#   docker build -t knowlective .

# Fully qualified, for Podman (it asks which registry a short name means).
FROM docker.io/library/node:24-bookworm-slim AS base
# openssl: Prisma's schema engine (used by `prisma migrate deploy`).
# upgrade: Debian's security fixes, before the Node image is rebuilt with them.
# A stalled mirror gave up on after 30 seconds and tried again (5 times),
# rather than hanging the build (it once stalled in CI until the job's limit).
RUN printf 'Acquire::Retries "5";\nAcquire::http::Timeout "30";\nAcquire::https::Timeout "30";\n' \
    > /etc/apt/apt.conf.d/80-retries \
  && apt-get update \
  && apt-get upgrade -y \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
# npm is only needed to install pnpm: removed afterwards, so the image doesn't
# carry its bundled dependencies (and their vulnerabilities).
RUN npm install -g pnpm@12.16.1 \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
# Dependencies are installed at build time only. Without this, `pnpm <script>`
# (e.g. admin:recover in the container) first tries to reinstall them.
ENV pnpm_config_verify_deps_before_run=false
WORKDIR /app
# prisma.config.ts requires DATABASE_URL to be set even for commands that
# don't connect (generate). The real value comes from the container's env.
ENV DATABASE_URL="postgresql://unused:unused@localhost:5432/unused"

# ---- Build: all dependencies, Prisma client, `next build` --------------------
FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY patches patches
RUN pnpm install --frozen-lockfile
COPY . .
# Built with a placeholder for the base path (KNOWLECTIVE_BASE_PATH): the real one
# is set when the container starts (docker/apply-base-path.mjs). The check
# fails the build if some form of the placeholder couldn't be replaced.
RUN pnpm db:generate \
  && KNOWLECTIVE_BASE_PATH=/__KNOWLECTIVE_BASE_PATH__ pnpm --filter web build \
  && rm -rf apps/web/.next/cache \
  && node docker/apply-base-path.mjs apps/web/.next /tmp/base-path-check --check
# The version, commit and build time shown in the admin console
# (apps/web/build-info.json; .dockerignore lets in .git/HEAD and refs only).
# KNOWLECTIVE_COMMIT overrides the commit (e.g. a build from a source archive).
ARG KNOWLECTIVE_COMMIT=""
RUN cd apps/web && KNOWLECTIVE_COMMIT="$KNOWLECTIVE_COMMIT" node --import tsx server/write-build-info.ts

# ---- Runtime: production dependencies only ----------------------------------
FROM base AS runtime
ENV NODE_ENV=production \
    PORT=3000
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY patches patches
# The store and cache are only needed while installing (node_modules
# hard-links to the store).
# pnpm's bundled node-gyp (and the tar it alone uses) only builds native
# modules during an install; nothing installs after this, and recovery commands
# only run scripts. Removed so the image doesn't carry it (tar 7.x: HIGH
# CVE-2026-140252, fixed only in tar 8, whose stream API node-gyp can't use).
RUN pnpm install --frozen-lockfile --prod \
  && rm -rf "$(pnpm store path)" /root/.cache/pnpm \
  && rm -rf /usr/local/lib/node_modules/pnpm/dist/node_modules/node-gyp \
    /usr/local/lib/node_modules/pnpm/dist/node_modules/tar \
    /usr/local/lib/node_modules/pnpm/dist/node-gyp-bin
# The embedding model of semantic search (~130MB), built in so that the
# server never downloads anything. Early, so the layer stays cached.
COPY apps/web/server/semantic-model.ts apps/web/server/download-model.ts apps/web/server/
ENV KNOWLECTIVE_MODEL_DIR=/app/models
# NODE_USE_ENV_PROXY: the download goes through HTTP(S)_PROXY when the build
# is given one (docker-compose.prod.yml); Node's fetch ignores them otherwise.
RUN cd apps/web && NODE_USE_ENV_PROXY=1 node --import tsx server/download-model.ts
ENV KNOWLECTIVE_MODEL_OFFLINE=1
# packages/shared is used as TypeScript source (by the app via tsx, and by
# the migrate / recovery commands).
COPY packages/shared/prisma packages/shared/prisma
COPY packages/shared/prisma.config.ts packages/shared/tsconfig.json packages/shared/
COPY packages/shared/src packages/shared/src
COPY packages/shared/scripts packages/shared/scripts
RUN pnpm db:generate
COPY apps/web/server apps/web/server
COPY apps/web/src apps/web/src
COPY apps/web/public apps/web/public
COPY apps/web/next.config.ts apps/web/tsconfig.json apps/web/
# The build output is a template: at start, docker/apply-base-path.mjs copies
# it to .next with the base path set. .next is owned by the app user (the
# copy, and Next.js's cache at runtime, are written there).
COPY --from=build /app/apps/web/.next apps/web/.next-template
COPY --from=build /app/apps/web/build-info.json apps/web/build-info.json
COPY docker/apply-base-path.mjs docker/apply-base-path.mjs
RUN mkdir apps/web/.next && chown node:node apps/web/.next
COPY --chmod=755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+(process.env.KNOWLECTIVE_BASE_PATH||'').replace(/\/+$/,'')+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["docker-entrypoint.sh"]
