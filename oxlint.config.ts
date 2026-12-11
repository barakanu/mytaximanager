import { defineConfig } from "oxlint";
import { APP_ERROR_HOME } from "./scripts/lint-rules/app-error-factories.mjs";
import {
  FRAMEWORK_MODULES,
  PURITY,
  WORKSPACE_DIRS,
  WORKSPACES,
  forbiddenPackagesFor,
  forbiddenPlatformFacetsFor,
  isApp,
  layerMessage,
  platformFacetMessage,
} from "./scripts/lint-rules/layers.mjs";
import { WEEK_SEEDING } from "./scripts/lint-rules/no-compiled-week.mjs";
import { LEDGER_WRITER } from "./scripts/lint-rules/one-ledger-writer.mjs";
import { ROUTE_BUILDERS } from "./scripts/lint-rules/route-casts.mjs";
import { TEST_FILES } from "./scripts/lint-rules/tests-stub-env.mjs";
import { UNIT_TESTS } from "./scripts/lint-rules/unit-tests.mjs";

/**
 * One configuration for the whole workspace, read by oxlint.
 *
 * Layer boundaries come from `scripts/lint-rules/layers.mjs` (also read by
 * dependency-cruiser). Custom `mtm/*` rules catch real failure modes; style
 * and naming habits are not enforced here. Categories stay off so an oxlint
 * release cannot turn rules on by moving them into a category.
 *
 * Wiring is proved by `scripts/lint-rules/wiring.test.mjs`.
 */

const root = import.meta.dirname;
const error = (names: string[], prefix = "") =>
  Object.fromEntries(names.map((name) => [`${prefix}${name}`, "error" as const]));

/**
 * The schema owner's tools. Whoever holds them can disable the triggers that
 * keep the ledger append-only, so nothing that serves a request or runs a job
 * may import them — only fixtures, maintenance scripts and break-glass.
 */
const OWNER_TOOLS = {
  group: ["@mtm/database/owner"],
  message:
    "The schema owner's tools are for fixtures and maintenance scripts, never for code that serves the fleet.",
};

/**
 * The `no-restricted-imports` option for one workspace: every `@mtm/*` package
 * its row in the layer table does not name, the framework for a library
 * package, and whatever the caller adds for a narrower scope. `allowed` names
 * single entry points a narrower scope may import although its row forbids
 * their package.
 */
function restrictedImports(
  workspace: string,
  extraPatterns: object[] = [],
  allowed: string[] = [],
) {
  const layer = forbiddenPackagesFor(workspace).map((to: string) =>
    layerPattern(workspace, to, allowed),
  );
  const platformFacets = forbiddenPlatformFacetsFor(workspace).map((facet: string) => ({
    group: [`@mtm/platform/${facet}`, `@mtm/platform/${facet}/*`],
    message: platformFacetMessage(workspace, facet),
  }));
  const framework = isApp(workspace) ? [] : FRAMEWORK_MODULES;
  return [
    "error",
    { patterns: [...layer, ...framework, ...platformFacets, ...extraPatterns] },
  ] as const;
}

/**
 * The pattern refusing one package: its name and everything under it. An
 * allowed entry point is re-admitted by a negated pattern after them, which
 * oxlint reads in order. Not a regular expression with a look-ahead: oxlint's
 * engine has none, and a pattern it cannot compile refuses nothing, in
 * silence (`wiring.test.mjs` holds the exception to both its halves).
 */
function layerPattern(workspace: string, to: string, allowed: string[]) {
  const admitted = allowed.filter((entry) => entry.startsWith(`@mtm/${to}/`));
  return {
    group: [`@mtm/${to}`, `@mtm/${to}/*`, ...admitted.map((entry) => `!${entry}`)],
    message: layerMessage(workspace, to),
  };
}

/** ESLint's recommended set, the part that holds for every file. */
const RECOMMENDED = [
  "for-direction",
  "no-async-promise-executor",
  "no-case-declarations",
  "no-compare-neg-zero",
  "no-cond-assign",
  "no-constant-binary-expression",
  "no-constant-condition",
  "no-control-regex",
  "no-debugger",
  "no-delete-var",
  "no-dupe-else-if",
  "no-duplicate-case",
  "no-empty",
  "no-empty-character-class",
  "no-empty-pattern",
  "no-empty-static-block",
  "no-ex-assign",
  "no-extra-boolean-cast",
  "no-fallthrough",
  "no-global-assign",
  "no-invalid-regexp",
  "no-irregular-whitespace",
  "no-loss-of-precision",
  "no-misleading-character-class",
  "no-nonoctal-decimal-escape",
  "no-prototype-builtins",
  "no-regex-spaces",
  "no-self-assign",
  "no-shadow-restricted-names",
  "no-sparse-arrays",
  "no-unassigned-vars",
  "no-unsafe-finally",
  "no-unsafe-optional-chaining",
  "no-unused-labels",
  "no-unused-private-class-members",
  "no-useless-assignment",
  "no-useless-backreference",
  "no-useless-catch",
  "no-useless-escape",
  "preserve-caught-error",
  "require-yield",
  "use-isnan",
  "valid-typeof",
  // What typescript-eslint's recommended set asked of the base rules.
  "no-array-constructor",
  "no-unused-expressions",
];

/**
 * The part the compiler answers for a TypeScript file, so it is asked of
 * JavaScript alone: the repository's scripts, the build entries and the
 * service worker.
 */
const RECOMMENDED_FOR_JAVASCRIPT = [
  "constructor-super",
  "getter-return",
  "no-class-assign",
  "no-const-assign",
  "no-dupe-class-members",
  "no-dupe-keys",
  "no-func-assign",
  "no-import-assign",
  "no-new-native-nonconstructor",
  "no-obj-calls",
  "no-redeclare",
  "no-setter-return",
  "no-this-before-super",
  "no-undef",
  "no-unreachable",
  "no-unsafe-negation",
  "no-with",
];

/** typescript-eslint's recommended set. */
const TYPESCRIPT_RECOMMENDED = [
  "ban-ts-comment",
  "no-duplicate-enum-values",
  "no-empty-object-type",
  "no-explicit-any",
  "no-extra-non-null-assertion",
  "no-misused-new",
  "no-namespace",
  "no-non-null-asserted-optional-chain",
  "no-require-imports",
  "no-this-alias",
  "no-unnecessary-type-constraint",
  "no-unsafe-declaration-merging",
  "no-unsafe-function-type",
  "no-wrapper-object-types",
  "prefer-as-const",
  "prefer-namespace-keyword",
  "triple-slash-reference",
];

/** Next's recommended set and its core-web-vitals set. */
const NEXT = [
  "google-font-display",
  "google-font-preconnect",
  "inline-script-id",
  "next-script-for-ga",
  "no-assign-module-variable",
  "no-async-client-component",
  "no-before-interactive-script-outside-document",
  "no-css-tags",
  "no-document-import-in-page",
  "no-duplicate-head",
  "no-head-element",
  "no-head-import-in-document",
  "no-html-link-for-pages",
  "no-img-element",
  "no-page-custom-font",
  "no-script-component-in-head",
  "no-styled-jsx-in-document",
  "no-sync-scripts",
  "no-title-in-document-head",
  "no-typos",
  "no-unwanted-polyfillio",
];

/** jsx-a11y's recommended set, the rules that take no option. */
const A11Y = [
  "alt-text",
  "anchor-has-content",
  "anchor-is-valid",
  "aria-activedescendant-has-tabindex",
  "aria-props",
  "aria-proptypes",
  "aria-role",
  "aria-unsupported-elements",
  "autocomplete-valid",
  "click-events-have-key-events",
  "heading-has-content",
  "html-has-lang",
  "iframe-has-title",
  "img-redundant-alt",
  "label-has-associated-control",
  "media-has-caption",
  "mouse-events-have-key-events",
  "no-access-key",
  "no-distracting-elements",
  "role-has-required-aria-props",
  "role-supports-aria-props",
  "scope",
  "tabindex-no-positive",
];

const KEYS = ["onKeyUp", "onKeyDown", "onKeyPress"];
const MENUS = ["listbox", "menu", "menubar", "radiogroup", "tablist", "tree", "treegrid"];

/** One override per workspace, over everything in it: source, tests, scripts, configuration. */
const layerOverrides = WORKSPACES.map((workspace: string) => ({
  files: [`${WORKSPACE_DIRS[workspace]}/**/*.{ts,tsx}`],
  rules: { "no-restricted-imports": restrictedImports(workspace) },
}));

/**
 * The domain must stay importable from anywhere: no I/O, no browser store, no
 * ORM. Its tests may read a catalogue from disk; its source may not.
 */
const purityOverrides = Object.entries(PURITY).map(([workspace, patterns]) => ({
  files: [`${WORKSPACE_DIRS[workspace]}/src/**/*.ts`],
  excludeFiles: ["**/*.test.ts"],
  rules: { "no-restricted-imports": restrictedImports(workspace, patterns as object[]) },
}));

export default defineConfig({
  plugins: ["typescript", "react", "jsx-a11y", "nextjs"],
  // The repository's own rules (`scripts/lint-rules/`), each switched on
  // below, on the files it is about; its file says why it exists.
  jsPlugins: [`${root}/scripts/lint-rules/plugin.mjs`],
  options: {
    // The few rules that need types run on the compiler's own program
    // (oxlint-tsgolint), each package through its own tsconfig, so lint sees
    // what `tsc` sees.
    typeAware: true,
    // A directive that silences nothing is a leftover: refused like a finding.
    reportUnusedDisableDirectives: "error",
  },
  categories: {
    correctness: "off",
    suspicious: "off",
    pedantic: "off",
    perf: "off",
    style: "off",
    restriction: "off",
    nursery: "off",
  },
  settings: {
    // The application lives in a workspace package, so the Next rules have to
    // be told where its routes are rather than assuming the repository root.
    next: { rootDir: ["apps/web"] },
  },
  ignorePatterns: [
    "**/node_modules/**",
    "**/.next/**",
    "**/dist/**",
    "**/coverage/**",
    "**/playwright-report/**",
    "packages/database/src/generated/**",
    "backups/**",
    // Local one-off imports; never part of the product tree.
    "data/**",
  ],

  rules: {
    ...error(RECOMMENDED),
    ...error(TYPESCRIPT_RECOMMENDED, "typescript/"),
    "no-constant-condition": ["error", { checkLoops: "allExceptWhileTrue" }],
    // An unused binding is a leftover or a mistake; a leading underscore is
    // how to say "deliberately ignored".
    "no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    "typescript/consistent-type-imports": [
      "error",
      { prefer: "type-imports", fixStyle: "inline-type-imports" },
    ],
    eqeqeq: ["error", "always", { null: "ignore" }],
    // One log line, and it is `log` from `@mtm/platform/observability`: five shapes of
    // `console.error(JSON.stringify(...))` were five things to grep for and
    // four of them carried no level. So no `console` anywhere, with no
    // `allow` list; the programs that do write to a terminal are listed
    // once, further down, and that is the only override that touches the rule.
    "no-console": "error",
  },

  overrides: [
    {
      files: ["**/*.{js,mjs,cjs}"],
      rules: {
        ...error(RECOMMENDED_FOR_JAVASCRIPT),
        "no-redeclare": ["error", { builtinGlobals: true }],
      },
    },
    {
      files: ["**/*.{ts,tsx,mts,cts}"],
      rules: error(["no-var", "prefer-const", "prefer-rest-params", "prefer-spread"]),
    },

    {
      // The few rules that need types, rather than the whole type-checked
      // preset: each of these is a bug class that has cost money in a ledger —
      // a write nobody awaited, a promise handed to something that expected a
      // boolean, a new enum member a `switch` silently ignores.
      files: ["**/*.{ts,tsx}"],
      // Tool configuration outside every package's `include`, and the one
      // TypeScript module of the repository's tooling (`scripts/*.ts`, which
      // the packages that import it type-check): there is no program to type
      // them against here, and nothing in them is asynchronous.
      excludeFiles: [
        "**/vitest.config.ts",
        "packages/database/prisma.config.ts",
        "scripts/*.ts",
        "oxlint.config.ts",
      ],
      rules: {
        "typescript/no-floating-promises": "error",
        "typescript/no-misused-promises": "error",
        "typescript/switch-exhaustiveness-check": [
          "error",
          { considerDefaultExhaustiveForUnions: true, requireDefaultForNonUnion: false },
        ],
      },
    },

    {
      // The exceptions, each one a program a person runs and reads the output of,
      // or a test that asserts on what was written.
      files: [
        "scripts/**",
        "packages/*/scripts/**",
        "apps/*/build.mjs",
        "packages/database/prisma/seed.ts",
        // The image's HEALTHCHECK: Docker shows this line beside the exit code,
        // and a JSON envelope round "no heartbeat yet" helps nobody at 03:00.
        "apps/worker/src/healthcheck.ts",
        // `log` is the one module that may reach the console; it says so itself.
        "packages/platform/src/observability/log.ts",
        "**/*.test.{ts,tsx,mjs}",
      ],
      rules: { "no-console": "off" },
    },

    {
      // A refusal test names what it expects; a bare `toThrow()` passes on any
      // failure, a typo included.
      files: ["**/*.test.{ts,tsx}"],
      plugins: ["vitest"],
      rules: { "vitest/require-to-throw-message": "error" },
    },

    {
      // An AppError is built by a factory, everywhere but where the factories
      // live: a status chosen at a call site is how the second spelling of a
      // refusal arrived (the rule's file).
      files: ["**/*.{ts,tsx,mjs}"],
      excludeFiles: [APP_ERROR_HOME],
      rules: { "mtm/app-error-factories": "error" },
    },

    {
      // The time is a parameter (the rule's file). Every package takes it from
      // its caller, and reads the clock only where the caller can replace the
      // reading: a parameter's default, or a clock handed on as a value. Tests
      // and their fakes are the callers, and pin it as they need.
      files: ["packages/*/src/**/*.ts"],
      excludeFiles: [
        "**/*.test.ts",
        "packages/*/src/test/**",
        "packages/*/src/testing/**",
        // Facet fakes under `@mtm/platform` (e.g. storage/testing).
        "packages/*/src/**/testing/**",
      ],
      rules: { "mtm/no-clock-read": ["error", { edges: true }] },
    },
    {
      // The domain takes neither: it is given the time by whoever calls it.
      // Offline-queue decisions keep the softer edge (a replaceable default),
      // as they did when they lived in their own package.
      files: ["packages/domain/src/**/*.ts"],
      excludeFiles: [
        "**/*.test.ts",
        "packages/domain/src/test/**",
        "packages/domain/src/offline/**",
      ],
      rules: { "mtm/no-clock-read": ["error", { edges: false }] },
    },
    {
      // Nor does the worker: its entry point reads the clock once and hands it
      // down (`WorkerOptions.now`), so every decision it makes can be tested on
      // a fake one. The image's HEALTHCHECK is an entry of its own, which
      // compares the heartbeat's age with the time.
      files: ["apps/worker/src/**/*.ts"],
      excludeFiles: [
        "**/*.test.ts",
        "apps/worker/src/test-support.ts",
        "apps/worker/src/main.ts",
        "apps/worker/src/healthcheck.ts",
      ],
      rules: { "mtm/no-clock-read": ["error", { edges: false }] },
    },

    {
      // A test changes the environment through `vi.stubEnv`, which the shared
      // vitest configuration undoes before the next test (the rule's file).
      files: TEST_FILES,
      excludeFiles: [
        // Binds this Vitest worker to its cloned database before any import of
        // prisma. `vi.stubEnv` would be undone in `afterEach` and the next file
        // would open the template.
        "packages/services/tests/support/bind-worker-database.ts",
      ],
      rules: { "mtm/tests-stub-env": "error" },
    },

    {
      // A test beside its module reaches no database; those that do live under
      // packages/services/tests (the rule's file). The database package tests
      // its own client.
      files: UNIT_TESTS,
      excludeFiles: ["packages/database/**"],
      rules: { "mtm/unit-tests": "error" },
    },

    // The layer table, one override per workspace, then the two purity ones.
    ...layerOverrides,
    ...purityOverrides,

    {
      // The services connect as the application role and nothing else. Their
      // integration tests and scripts may use the owner to truncate and seed;
      // their source may not.
      files: ["packages/services/src/**/*.ts"],
      rules: { "no-restricted-imports": restrictedImports("services", [OWNER_TOOLS]) },
    },

    {
      // The working week is the database's; the compiled one only seeds it (the
      // rule's file). Tests may build what a fresh database holds from it.
      files: ["apps/*/src/**/*.{ts,tsx}", "packages/*/src/**/*.ts", "packages/*/scripts/**/*.ts"],
      excludeFiles: [...TEST_FILES, ...WEEK_SEEDING],
      rules: { "mtm/no-compiled-week": "error" },
    },

    {
      // Money lines have one writer (the rule's file).
      files: ["packages/services/src/**/*.ts"],
      excludeFiles: [LEDGER_WRITER],
      rules: { "mtm/one-ledger-writer": "error" },
    },

    {
      files: ["apps/web/**/*.{ts,tsx}"],
      rules: {
        ...error(NEXT, "nextjs/"),
        // The offline queue is read through hooks (`useDeviceQueue`): a hook
        // called under a condition or an effect that reads a value it did not
        // declare is a screen that works until the second render.
        "react/rules-of-hooks": "error",
        "react/exhaustive-deps": "error",
        // Two screens shipped as error pages this way, past types and unit tests:
        // only the production bundle fails. The rule's own file says what it sees.
        "mtm/no-functions-to-client-components": [
          "error",
          { alias: { "@/": `${root}/apps/web/src/` } },
        ],
        // A page is reached through the router (the rule's file). Next's own
        // rule for it is the one of its set oxlint does not carry.
        "mtm/no-location-navigation": "error",
        // Raw date inputs skip locale and the fleet calendar ceiling.
        "mtm/no-raw-date-input": "error",
        // The layer row again: a later matching override replaces the rule
        // rather than merging into it. The two source-layout patterns are added
        // for `src/**` alone, in the override below.
        "no-restricted-imports": restrictedImports("web"),
      },
    },

    {
      // An href is built in lib/routes.ts, the one file that turns a checked
      // path into a `Route` (the rule's file).
      files: ["apps/web/**/*.{ts,tsx}"],
      excludeFiles: [ROUTE_BUILDERS],
      rules: { "mtm/no-route-casts": "error" },
    },

    {
      // What a screen reader and a keyboard need from the markup: a label on
      // every control, a role that matches what an element does, no handler on
      // something nobody can focus. jsx-a11y's recommended set, on the
      // application's components; the end-to-end suite runs axe over the pages
      // themselves (`e2e/support/axe.ts`), which sees what JSX cannot.
      files: ["apps/web/src/**/*.tsx"],
      rules: {
        ...error(A11Y, "jsx-a11y/"),
        "jsx-a11y/interactive-supports-focus": [
          "error",
          {
            tabbable: [
              "button",
              "checkbox",
              "link",
              "searchbox",
              "spinbutton",
              "switch",
              "textbox",
            ],
          },
        ],
        "jsx-a11y/no-interactive-element-to-noninteractive-role": [
          "error",
          { tr: ["none", "presentation"], canvas: ["img"] },
        ],
        "jsx-a11y/no-noninteractive-element-interactions": [
          "error",
          {
            handlers: ["onClick", "onError", "onLoad", "onMouseDown", "onMouseUp", ...KEYS],
            alert: KEYS,
            body: ["onError", "onLoad"],
            dialog: KEYS,
            iframe: ["onError", "onLoad"],
            img: ["onError", "onLoad"],
          },
        ],
        "jsx-a11y/no-noninteractive-element-to-interactive-role": [
          "error",
          {
            ul: MENUS,
            ol: MENUS,
            li: [
              "menuitem",
              "menuitemradio",
              "menuitemcheckbox",
              "option",
              "row",
              "tab",
              "treeitem",
            ],
            table: ["grid"],
            td: ["gridcell"],
            fieldset: ["radiogroup", "presentation"],
          },
        ],
        "jsx-a11y/no-noninteractive-tabindex": [
          "error",
          { tags: [], roles: ["tabpanel"], allowExpressionValues: true },
        ],
        "jsx-a11y/no-static-element-interactions": [
          "error",
          {
            allowExpressionValues: true,
            handlers: ["onClick", "onMouseDown", "onMouseUp", "onKeyPress", "onKeyDown", "onKeyUp"],
          },
        ],
        // A field focused when the form it belongs to opens, on the tap that
        // opened it — the amount under "another figure", the reason of a
        // correction — is focus following the person, which is what a screen
        // reader needs; so is the identifier on a page that is only a sign-in.
        // The rule cannot tell those from a page stealing focus as it loads, so
        // it stays on for bare elements, and the components (`Input`,
        // `AmountInput`) are trusted with it.
        "jsx-a11y/no-autofocus": ["error", { ignoreNonDOM: true }],
        // Tailwind's reset takes the bullets off a list, and Safari's screen
        // reader then stops calling it one: `role="list"` puts that back.
        "jsx-a11y/no-redundant-roles": ["error", { ul: ["list"], ol: ["list"] }],
      },
    },

    {
      // Source layout, for the application's source alone: a route folder is not
      // a library, and a sibling folder reached sideways is a shared module in
      // hiding. Scoped to `src/**` because `../` out of the app's root is how the
      // workspace's own tooling is imported (vitest.config.ts reads
      // `../../vitest.shared.mjs`), which is not what either rule is about.
      files: ["apps/web/src/**/*.{ts,tsx}"],
      rules: {
        "no-restricted-imports": restrictedImports("web", [
          {
            group: ["@/app/(app)/*/**"],
            message:
              "A route folder is not a library. Shared components live in @/components, shared helpers in @/lib.",
          },
          {
            group: ["../*/**"],
            message:
              "Reaching sideways into a sibling folder hides a shared module. Move it to @/components or @/lib.",
          },
        ]),
      },
    },

    {
      // The service worker is hand-written source and runs in a worker scope,
      // which has neither `window` nor `document`.
      files: ["apps/web/public/sw.js"],
      rules: {
        // oxlint reads a parameter named like a global (`clients`, below) as a
        // redeclaration of it, which ESLint's rule did not: a parameter
        // shadows. A name declared twice is still refused.
        "no-redeclare": ["error", { builtinGlobals: false }],
      },
      globals: {
        self: "readonly",
        caches: "readonly",
        clients: "readonly",
        fetch: "readonly",
        Response: "readonly",
        Request: "readonly",
        URL: "readonly",
        console: "readonly",
      },
    },

    {
      // Repository tooling: Node scripts that build, check and generate. Run by
      // hand and by the hooks, never bundled and never shipped. They live in
      // three places — the repository root, a package's own `scripts/`, and the
      // build entry an application owns — and all three want the same globals.
      files: ["scripts/**/*.mjs", "packages/*/scripts/**/*.mjs", "apps/*/build.mjs"],
      globals: {
        process: "readonly",
        console: "readonly",
        URL: "readonly",
        Buffer: "readonly",
        // undici's fetch and the timers are globals; smoke probes use them.
        fetch: "readonly",
        AbortController: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
      },
    },
  ],
});
