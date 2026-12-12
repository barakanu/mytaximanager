# syntax=docker/dockerfile:1
#
# Multi-stage production images for the ledger stack.
#
# Targets:
#   runner  — Next.js standalone web app (small)
#   worker  — bundled scheduler + production Node deps only (small)
#   migrate — Prisma CLI + provision script (one-shot)
#   backup  — pg_dump, age and rclone (encrypted dumps and photographs, restore)
#
# Third-party images are pinned by tag and digest: the tag says what it is, the
# digest makes the build reproducible, and Dependabot moves both together.
#
# Every image that runs keeps a user of its own, a HEALTHCHECK for the
# long-running ones, no credential in an ENV and no package manager.

FROM node:26.14.0-alpine3.24@sha256:0b8e30cad39525bc7475b098af04fae90f37a981945a51bc129288087ec9129f AS node
# Alpine packages the pinned base still ships below a published fix, raised to
# the fixed release: busybox and its ssl_client (CVE-2026-140044), OpenSSL
# (CVE-2026-107494, CVE-2026-124709). A floor rather than `apk upgrade`: the
# line says what moved and why, and a rebuilt base that already carries them
# makes it a no-op. Drop a package once the image scan passes without it; the
# backup image below carries the same floors for the same base packages.
RUN apk add --no-cache \
    'busybox>=1.37.0-r32' 'ssl_client>=1.37.0-r32' \
    'libcrypto3>=3.5.10-r0' 'libssl3>=3.5.10-r0'
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# pnpm, at the version `packageManager` names (move the two together).
# Installed with npm: the Node image has shipped no
# corepack since Node 25.
FROM node AS base
RUN npm install --global --ignore-scripts pnpm@12.16.1

# ---------------------------------------------------------------------------
# Dependency fetch — the lockfile and the catalog and overrides it was resolved
# with, which pnpm holds it to; no manifest and no source, so an edit to either
# does not re-download.
# ---------------------------------------------------------------------------
FROM base AS pnpm-fetch
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch

# ---------------------------------------------------------------------------
# Full workspace install from the offline store.
#
# Manifests only, deliberately. What gets installed is a function of the
# lockfile and the package.json files and of nothing else, so copying source
# here would throw the whole install away every time a line of TypeScript
# changed — the most expensive layer invalidated by the cheapest edit.
# ---------------------------------------------------------------------------
FROM pnpm-fetch AS deps
COPY package.json ./
COPY apps/web/package.json ./apps/web/
COPY apps/worker/package.json ./apps/worker/
COPY packages/database/package.json ./packages/database/
COPY packages/domain/package.json ./packages/domain/
COPY packages/platform/package.json ./packages/platform/
COPY packages/services/package.json ./packages/services/
COPY packages/tsconfig/package.json ./packages/tsconfig/
# Skip husky in the image; there is no .git and no commit hooks to install.
ENV HUSKY=0
# Lifecycle scripts are allowBuilds-gated in pnpm-workspace.yaml; --ignore-scripts
# then an explicit rebuild runs only the packages that list needs to compile.
RUN pnpm install --frozen-lockfile --offline --ignore-scripts \
  && pnpm rebuild @prisma/client @prisma/engines prisma sharp @tailwindcss/oxide esbuild

# ---------------------------------------------------------------------------
# Build web standalone and worker bundle.
# ---------------------------------------------------------------------------
FROM deps AS build
COPY . .
# The build context has no `.git` (see `.dockerignore`), so the commit the
# footer names has to arrive from the builder. CI passes `github.sha`; a local
# `docker build --build-arg MTM_GIT_SHA=$(git rev-parse HEAD)` does the same.
ARG MTM_GIT_SHA=unknown
ARG MTM_BUILD_TIME
ENV MTM_GIT_SHA=$MTM_GIT_SHA
ENV MTM_BUILD_TIME=$MTM_BUILD_TIME
# Where the footer's source link points (the rule is in
# `apps/web/src/lib/resolve-build-info.ts`). CI passes the repository it runs
# in, so a fork's images point at the fork; with none of the three the
# manifest's `repository` is used. A RUN sees build arguments as its
# environment, so nothing here outlives the build. Every target built from
# this stage must be given the same three, or it misses the stage's cache.
ARG GITHUB_SERVER_URL
ARG GITHUB_REPOSITORY
ARG MTM_SOURCE_URL
# No database exists in a build, and none is named: the client is generated
# from the schema alone, and every page is served on request (the root layout
# says so), so `next build` renders none and asks for no address.
# The client has to exist before either application is compiled; the two
# applications do not depend on each other, so they are built together. The
# standalone bundle is completed by the same script the end-to-end suite and CI
# use, so what they test is what this image ships.
RUN pnpm --filter @mtm/database run generate \
  && pnpm --filter @mtm/web run build \
  && sh scripts/assemble-standalone.sh \
  && pnpm --filter @mtm/worker run build

# ---------------------------------------------------------------------------
# Provisioner bundle for the migrate image.
#
# Its own stage, over the database package alone: the provisioner imports `pg`
# and nothing from the applications, so neither a page edit nor the Next build
# stands between a schema change and its migrate image.
# ---------------------------------------------------------------------------
FROM deps AS provision-build
COPY packages/tsconfig ./packages/tsconfig
# The database package's own imports, which esbuild inlines: `@mtm/domain`
# (the operating terms, the bootstrap's validation) and `@mtm/platform`
# (security hashes for break-glass), which imports only the domain.
COPY packages/domain ./packages/domain
COPY packages/platform ./packages/platform
COPY packages/database ./packages/database
RUN pnpm --filter @mtm/database run build:provision

# ---------------------------------------------------------------------------
# Third-party licence texts for the three Node images.
#
# The web bundle is traced down to the modules it loads and the worker and the
# provisioner are bundled, so the packages' own licence files do not reach an
# image. This writes them out once, from the workspace install, for every
# production dependency; `node-runtime` below carries the file. Its own stage,
# over the install and one script: a source edit does not rewrite it. A
# failure of `pnpm` fails the build without `pipefail`: the script refuses
# anything on its input that is not a report.
# ---------------------------------------------------------------------------
FROM deps AS licenses
COPY scripts/lib/run-main.mjs ./scripts/lib/run-main.mjs
COPY scripts/third-party-licenses.mjs ./scripts/third-party-licenses.mjs
RUN pnpm licenses list --recursive --prod --json \
  | node scripts/third-party-licenses.mjs > /THIRD_PARTY_LICENSES.txt

# ---------------------------------------------------------------------------
# What the two long-running images have in common.
#
# The `mtm` user, and the two refusals that make a misconfigured deployment a
# container that will not boot rather than a credential nobody noticed:
#
#   MTM_REFUSE_FOREIGN_SECRETS   refuse to start holding another service's
#                                credentials — the schema owner's password, the
#                                backup role's (`refuseForeignSecrets` in
#                                @mtm/platform/security)
#   MTM_REFUSE_INSECURE_PRODUCTION  refuse the local object-store credential, or
#                                a public origin that is not https
#                                (`refuseInsecureProduction`)
#
# Both are flags of the image, not of NODE_ENV: the end-to-end suite serves this
# same bundle on http://127.0.0.1 and must keep starting.
# ---------------------------------------------------------------------------
# The package managers are build tools, and the images that run carry none of
# them: npm ships its own dependency tree (tar, sigstore, pacote…), which a
# scanner rightly counts against the image, and nothing calls it at run time.
# The Node image no longer ships corepack or yarn; their paths stay on the
# line, so a base image that brought one back would not bring it into an image
# that runs.
FROM node AS node-runtime
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg
# The licences an image is distributed under travel with it: the project's
# own, the summary of what it is built from, and the texts the `licenses`
# stage collected.
COPY LICENSE THIRD_PARTY_NOTICES.md /usr/share/licenses/mytaximanager/
COPY --from=licenses /THIRD_PARTY_LICENSES.txt /usr/share/licenses/mytaximanager/

FROM node-runtime AS runtime
ENV NODE_ENV=production
ENV MTM_REFUSE_FOREIGN_SECRETS=1
ENV MTM_REFUSE_INSECURE_PRODUCTION=1
RUN addgroup -S mtm && adduser -S mtm -G mtm

# ---------------------------------------------------------------------------
# Web app — Next standalone output, no monorepo node_modules.
# ---------------------------------------------------------------------------
FROM runtime AS runner
ENV PORT=3000
# Docker sets HOSTNAME to the container id. Next binds to that name only, so a
# HEALTHCHECK on 127.0.0.1 would refuse even while published ports work.
ENV HOSTNAME=0.0.0.0
# Already assembled in `build`: server, `public/` and `.next/static/` together.
COPY --from=build /app/apps/web/.next/standalone ./
# The backup service's status volume, read-only here. Owned by the backup's
# uid as in its own image: a new named volume takes the owner of the directory
# of whichever container mounts it first, so both say the same.
RUN mkdir -p /backup-status && chown 10001:10001 /backup-status && chmod 0755 /backup-status
USER mtm
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# `exec` so SIGTERM reaches the server. HOSTNAME is forced here because Docker
# otherwise sets it to the container id and Next binds only to that name.
CMD ["sh", "-c", "export HOSTNAME=0.0.0.0 PORT=${PORT:-3000}; exec node apps/web/server.js"]

# ---------------------------------------------------------------------------
# Worker runtime deps — a small pnpm project of its own, no workspace, no Next.js.
#
# `--frozen-lockfile` installs exactly what the project's `pnpm-lock.yaml`
# records and fails when the manifest disagrees with it. `pnpm check:image-deps`
# keeps both at the versions the workspace pins.
# ---------------------------------------------------------------------------
FROM base AS worker-deps
COPY apps/worker/docker/package.json apps/worker/docker/pnpm-lock.yaml apps/worker/docker/pnpm-workspace.yaml ./
# Install scripts are opt-in here as they are in the workspace: the project's
# `allowBuilds` allows none, and pnpm stops on a dependency that has a script
# and no line there.
RUN pnpm install --frozen-lockfile --prod --ignore-scripts

# ---------------------------------------------------------------------------
# Worker — bundled ESM + the handful of native/runtime packages it needs.
# ---------------------------------------------------------------------------
FROM runtime AS worker
# Touched on every scheduler tick and standby poll; /tmp is a tmpfs in compose,
# where the root filesystem is read-only.
ENV WORKER_HEARTBEAT_FILE=/tmp/mtm-worker.heartbeat
COPY --from=worker-deps /app/node_modules ./node_modules
COPY --from=worker-deps /app/package.json ./package.json
# The whole directory: the bundle is split, so message catalogues are chunks
# beside `main.js` rather than inside it.
COPY --from=build /app/apps/worker/dist/ ./
USER mtm
# Unhealthy once no tick has touched the heartbeat for three minutes: a wedged
# event loop, or a loop that stopped, both look like "nothing to do" otherwise.
HEALTHCHECK --interval=60s --timeout=5s --start-period=2m --retries=2 \
  CMD ["node", "healthcheck.js"]
CMD ["node", "main.js"]

# ---------------------------------------------------------------------------
# Migrate runtime deps — Prisma CLI + pg for the provisioner, from a lockfile.
# ---------------------------------------------------------------------------
FROM base AS migrate-deps
COPY packages/database/docker/package.json packages/database/docker/pnpm-lock.yaml packages/database/docker/pnpm-workspace.yaml ./
# Install scripts are opt-in here as they are in the workspace: the project's
# `allowBuilds` runs exactly the two Prisma packages' and no other.
# `@prisma/engines`' postinstall is the fetch of the schema engine
# `docker/migrate-entrypoint.sh` spawns, and it downloads with
# `failSilent: true` — so the binary is checked here, at build, rather than
# discovered missing during a migration.
RUN pnpm install --frozen-lockfile --prod --ignore-scripts \
  && pnpm rebuild @prisma/client @prisma/engines prisma \
  && ls node_modules/@prisma/engines/schema-engine-* >/dev/null

# ---------------------------------------------------------------------------
# Migrate — one-shot schema owner: deploy migrations, then grant mtm_app.
# ---------------------------------------------------------------------------
#
# Not off `runtime`: this is the one image that legitimately holds the schema
# owner's credentials, so it must not refuse foreign secrets.
FROM node-runtime AS migrate
ENV NODE_ENV=production
# No update check from a one-shot container that has nothing to do with it.
ENV CHECKPOINT_DISABLE=1
# Read-only root in compose: whatever the Prisma CLI caches goes to the tmpfs.
ENV HOME=/tmp
COPY packages/database/docker/package.json ./package.json
COPY --from=migrate-deps /app/node_modules ./node_modules
# The schema and the migrations, and nothing else that lives beside them: the
# seed, the placeholder accounts it opens and their shared password have no
# business in a production image. Migrations first, so a schema-only edit does
# not invalidate that layer; `migration_lock.toml` is inside them.
COPY packages/database/prisma/migrations ./prisma/migrations
COPY packages/database/prisma/schema.prisma ./prisma/schema.prisma
COPY packages/database/docker/prisma.config.mjs ./prisma.config.mjs
COPY --from=provision-build /app/packages/database/dist/provision.js ./provision.js
# Break-glass, first-manager bootstrap and who runs the platform, run by hand:
#   docker compose run --rm migrate node reset-password.js <account>
#   docker compose run --rm migrate node bootstrap-manager.js --name "…" --username …
#   docker compose run --rm migrate node platform-operator.js grant <account>
COPY --from=provision-build /app/packages/database/dist/reset-password.js ./reset-password.js
COPY --from=provision-build /app/packages/database/dist/bootstrap-manager.js ./bootstrap-manager.js
COPY --from=provision-build /app/packages/database/dist/platform-operator.js ./platform-operator.js
COPY --chmod=0755 docker/migrate-entrypoint.sh ./migrate-entrypoint.sh
# The owner's credentials come from the environment; the process needs no root.
# Files stay root-owned and read-only to it: nothing here should change at run.
USER node
CMD ["./migrate-entrypoint.sh"]

# ---------------------------------------------------------------------------
# Backup — pg_dump + age + rclone, baked in so a cold start never ships
# plaintext (docs/operations.md, "Backups").
#
# Plain Alpine with the PostgreSQL client rather than the server image: no
# server binaries, and no `VOLUME` that leaves an anonymous volume behind every
# `docker compose run`. The client major is the server's in docker-compose.yml
# — pg_dump refuses a newer server: move the two together. The packages come from the Alpine branch the digest
# pins, which ships only security fixes.
#
# tini is PID 1 and forwards a stop to the whole process group, so a dump in
# progress dies with the script, whose trap removes the half-written file.
#
# Runs as uid 10001, not root. The backup directory must belong to it: a named
# volume inherits `/backups` below; a bind mount from an older, root-run image
# needs `chown -R 10001:10001` once.
# ---------------------------------------------------------------------------
FROM alpine:3.25.0@sha256:69447917796609cfd4bc55d0e4989e311549510ca3c5ee4eb768e25dce5f78bc AS backup
RUN apk add --no-cache age postgresql18-client rclone tini \
    'busybox>=1.37.0-r32' 'ssl_client>=1.37.0-r32' \
    'libcrypto3>=3.5.10-r0' 'libssl3>=3.5.10-r0' \
  && addgroup -S -g 10001 mtm-backup \
  && adduser -S -D -H -h /nonexistent -u 10001 -G mtm-backup mtm-backup \
  && mkdir -p /backups /backup-status \
  && chown 10001:10001 /backups /backup-status \
  && chmod 0700 /backups \
  && chmod 0755 /backup-status
COPY --chmod=0755 docker/backup-entrypoint.sh /usr/local/bin/mtm-backup
# No Node dependency here: the project's licence and the summary, which says
# where the Alpine packages' own terms and sources are.
COPY LICENSE THIRD_PARTY_NOTICES.md /usr/share/licenses/mytaximanager/
ENV BACKUP_DIR=/backups
# Where the last successful run is copied for the application to read.
ENV BACKUP_STATUS_DIR=/backup-status
# Read-only root: anything a tool caches goes to the tmpfs.
ENV HOME=/tmp
USER 10001:10001
STOPSIGNAL SIGTERM
# Unhealthy once the last successful run is older than BACKUP_MAX_AGE_HOURS
# (26 by default: a nightly run, plus slack). A first run over a large bucket
# can take a while, hence the start period.
HEALTHCHECK --interval=5m --timeout=10s --start-period=2h --retries=1 \
  CMD ["/usr/local/bin/mtm-backup", "health"]
ENTRYPOINT ["/sbin/tini", "-g", "--", "/usr/local/bin/mtm-backup"]
CMD ["daemon"]
