/**
 * dependency-cruiser: cycles and the layer rule, seen through resolved files.
 *
 * The linter refuses an `@mtm/*` import the layer table forbids; this refuses the
 * same edge however it is written — a relative path into another package, a
 * dynamic `import()`, a type-only import — and any cycle at all. The table is
 * `scripts/lint-rules/layers.mjs`; nothing about which package may see which
 * is written here.
 *
 *   pnpm check:layers
 */

import {
  FRAMEWORK_MODULES,
  PLATFORM_FACET_DIRS,
  PURITY,
  WORKSPACE_DIRS,
  WORKSPACES,
  forbiddenPackagesFor,
  forbiddenPlatformFacetsFor,
  layerMessage,
  platformFacetMessage,
} from "./scripts/lint-rules/layers.mjs";

/** One rule per forbidden edge of the table, from a workspace's tree to another's. */
const layerRules = WORKSPACES.flatMap((from) =>
  forbiddenPackagesFor(from).map((to) => ({
    name: `layers-${from}-${to}`,
    severity: "error",
    comment: layerMessage(from, to),
    from: { path: `^${WORKSPACE_DIRS[from]}/` },
    to: { path: `^${WORKSPACE_DIRS[to]}/` },
  })),
);

/** Facet edges inside `@mtm/platform`: web must not reach storage or security. */
const platformFacetRules = WORKSPACES.flatMap((from) =>
  forbiddenPlatformFacetsFor(from).map((facet) => ({
    name: `layers-${from}-platform-${facet}`,
    severity: "error",
    comment: platformFacetMessage(from, facet),
    from: { path: `^${WORKSPACE_DIRS[from]}/` },
    to: { path: `^${PLATFORM_FACET_DIRS[facet]}/` },
  })),
);

/** The packages some `no-restricted-imports` patterns name, as one path over node_modules. */
function installedAs(patterns) {
  const names = patterns
    .flatMap((pattern) => pattern.group)
    .filter((name) => !name.startsWith("node:") && !name.endsWith("/*"))
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return `(^|/)node_modules/(${names.join("|")})(/|$)`;
}

const purityRules = [
  {
    name: "domain-no-node-builtins",
    severity: "error",
    comment: PURITY.domain[0].message,
    from: { path: `^${WORKSPACE_DIRS.domain}/src/`, pathNot: "\\.test\\.ts$" },
    to: { dependencyTypes: ["core"] },
  },
  {
    name: "domain-no-ui-no-store",
    severity: "error",
    comment:
      "The domain (including the offline contract) must not drag in the interface, the browser database or the ORM.",
    from: { path: `^${WORKSPACE_DIRS.domain}/` },
    to: { path: installedAs([...FRAMEWORK_MODULES, ...PURITY.domain.slice(1)]) },
  },
];

/** @type {import("dependency-cruiser").IConfiguration} */
export default {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "No circular dependency anywhere: a module that cannot be read alone.",
      from: {},
      to: { circular: true },
    },
    {
      name: "packages-not-from-apps",
      severity: "error",
      comment: "A package never imports an application.",
      from: { path: "^packages/" },
      to: { path: "^apps/" },
    },
    ...layerRules,
    ...platformFacetRules,
    ...purityRules,
    {
      name: "no-unresolvable",
      severity: "error",
      comment: "An import nothing can resolve is a broken import.",
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    doNotFollow: { path: ["node_modules", "/generated/"] },
    exclude: { path: ["(^|/)\\.next/", "(^|/)dist/", "(^|/)coverage/", "(^|/)test-results/"] },
    // Where `@/…` points. The resolver reads the alias from a file of its own:
    // a tsconfig named here is read through the compiler's JavaScript API.
    webpackConfig: { fileName: ".dependency-cruiser.resolve.mjs" },
    // TypeScript is read by swc. dependency-cruiser's own TypeScript reader
    // needs the compiler's JavaScript API, which TypeScript 7 does not ship;
    // without either it falls back to a loose JavaScript parser and says it
    // may have missed imports. swc reads every import as written, so a
    // type-only import is an edge too: a cycle through a type is still a cycle.
    parser: "swc",
    combinedDependencies: true,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default", "types"],
      mainFields: ["module", "main", "types", "typings"],
      extensions: [".ts", ".tsx", ".d.ts", ".mts", ".js", ".mjs", ".cjs", ".json"],
    },
  },
};
