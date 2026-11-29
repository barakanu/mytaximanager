/**
 * The layer rule, as one table.
 *
 * Read by `oxlint.config.ts` (every `no-restricted-imports` block is generated
 * from it) and by `.dependency-cruiser.mjs` (the same edges, seen through
 * resolved files, so a relative path into another package is refused too).
 * `docs/architecture.md` is the prose; this file is the rule.
 *
 * A workspace may import the `@mtm/*` packages its row names and nothing else
 * of the repository's own. `@mtm/platform` holds four facets (security, i18n,
 * observability, storage); a row that names `platform` may still be refused
 * individual facets — see `PLATFORM_FACETS` and `forbiddenPlatformFacetsFor`.
 * The bottom of the stack — `domain` — imports nothing internal; `services`
 * sees every adapter; the two applications see the services and the facets
 * they need, never the database or the object store.
 */

import { builtinModules } from "node:module";

/** Which package may import which. Key: a workspace; value: the packages it may import. */
const LAYERS = {
  domain: [],
  platform: ["domain"],
  // `platform` for the security facet: the schema owner's tools (bootstrap,
  // break-glass, seed) write a password digest and clear throttle windows
  // outside every service, and the services sit above the database, so they
  // cannot go through them.
  database: ["domain", "platform"],
  services: ["domain", "database", "platform"],
  worker: ["domain", "services", "platform"],
  web: ["domain", "services", "platform"],
};

/**
 * Facets of `@mtm/platform`. A workspace that may import `platform` may still
 * be refused some of these; the object store and the security primitives stay
 * behind services for the applications.
 */
const PLATFORM_FACETS = ["security", "i18n", "observability", "storage"];

/** Which platform facets each workspace may import. Absent → every facet. */
const PLATFORM_FACET_ALLOW = {
  database: ["security"],
  worker: ["observability"],
  web: ["i18n", "observability"],
};

/** Where each workspace lives, relative to the repository root. */
export const WORKSPACE_DIRS = {
  domain: "packages/domain",
  platform: "packages/platform",
  database: "packages/database",
  services: "packages/services",
  worker: "apps/worker",
  web: "apps/web",
};

/** Where each platform facet's source lives, relative to the repository root. */
export const PLATFORM_FACET_DIRS = {
  security: "packages/platform/src/security",
  i18n: "packages/platform/src/i18n",
  observability: "packages/platform/src/observability",
  storage: "packages/platform/src/storage",
};

/**
 * Purity, beyond the internal graph. A library package is framework-free by
 * construction; the domain must stay importable from anywhere at all.
 */
export const FRAMEWORK_MODULES = [
  {
    group: ["react", "react-dom", "react/*", "react-dom/*"],
    message: "A library package must not depend on the interface.",
  },
  { group: ["next", "next/*"], message: "A library package must not depend on the framework." },
];

export const PURITY = {
  // The domain sits at the bottom of the stack: rules, message keys and the
  // offline queue's pure decisions — never I/O. Its tests may read catalogues;
  // its source has no file system, browser store or ORM.
  domain: [
    {
      group: ["node:*", ...builtinModules.filter((name) => !name.startsWith("_"))],
      message: "The domain is pure: no Node built-in, no I/O. Pass values in.",
    },
    {
      group: ["dexie", "dexie/*"],
      message: "IndexedDB persistence stays in apps/web.",
    },
    {
      group: ["@prisma/*", "prisma", "prisma/*"],
      message: "The domain must not know how anything is stored.",
    },
  ],
};

/** The workspaces the table names, in a stable order. */
export const WORKSPACES = Object.keys(LAYERS);

export function isApp(workspace) {
  return WORKSPACE_DIRS[workspace].startsWith("apps/");
}

/**
 * The packages `workspace` may not import: every row of the table but its own
 * and the ones it names.
 */
export function forbiddenPackagesFor(workspace) {
  const allowed = new Set(LAYERS[workspace]);
  return WORKSPACES.filter((other) => other !== workspace && !isApp(other) && !allowed.has(other));
}

/**
 * Platform facets `workspace` may not import. Empty when the row forbids the
 * whole package, or when every facet is admitted.
 */
export function forbiddenPlatformFacetsFor(workspace) {
  if (forbiddenPackagesFor(workspace).includes("platform")) return [];
  const allowed = PLATFORM_FACET_ALLOW[workspace];
  if (!allowed) return [];
  const admitted = new Set(allowed);
  return PLATFORM_FACETS.filter((facet) => !admitted.has(facet));
}

/** Why a workspace may not import a package: one sentence per direction. */
export function layerMessage(from, to) {
  if (to === "database" || to === "storage") {
    return `${from} goes through @mtm/services rather than reaching the ${to === "database" ? "database" : "object store"} itself.`;
  }
  if (to === "platform") {
    return `@mtm/platform is not a dependency of ${from} (scripts/lint-rules/layers.mjs).`;
  }
  if (LAYERS[to]?.includes(from) || to === "services") {
    return `@mtm/${to} sits above ${from}: a package must not depend on the layer above it.`;
  }
  return `@mtm/${to} is not a dependency of ${from} (scripts/lint-rules/layers.mjs).`;
}

/** Why a workspace may not import one platform facet. */
export function platformFacetMessage(from, facet) {
  if (facet === "storage") {
    return `${from} goes through @mtm/services rather than reaching the object store itself.`;
  }
  if (facet === "security") {
    return `${from} reaches security rules through @mtm/services/environment, not @mtm/platform/security.`;
  }
  return `@mtm/platform/${facet} is not a dependency of ${from} (scripts/lint-rules/layers.mjs).`;
}
