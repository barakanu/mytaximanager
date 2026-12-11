import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { sharedTest } from "../../vitest.shared.mjs";

export default defineConfig({
  // The application's tsconfig keeps JSX as written (`"jsx": "preserve"`) for
  // Next to compile; a test that mounts a component needs it compiled here,
  // with the same automatic runtime Next uses.
  oxc: { jsx: { runtime: "automatic" } },
  resolve: {
    alias: {
      // The same `@/` the application imports through (tsconfig `paths`), so a
      // route handler can be tested as written rather than through a copy.
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // `server-only` throws outside a React Server Components build, and a
      // test is not one. Its own empty module — what the package resolves to
      // under the `react-server` condition — once here, rather than a
      // `vi.mock` at the top of every file that loads a server module.
      "server-only": fileURLToPath(new URL("./node_modules/server-only/empty.js", import.meta.url)),
    },
  },
  test: {
    ...sharedTest,
    /**
     * Two environments. Node for everything that can be proven without a
     * browser — the queue against an IndexedDB, the route handlers, the pure
     * helpers. A browser-like one (jsdom) for the few tests that must mount a
     * hook or a component to prove when something happens: a drain on the
     * network's return, a wake at a backoff's end, an owner named before the
     * first drain. Those are named `*.dom.test.ts`.
     *
     * Each project names its own files: a project extending this config adds
     * its lists to the ones set here, so none is set here.
     */
    include: [],
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          include: sharedTest.include,
          exclude: ["**/node_modules/**", "src/**/*.dom.test.ts"],
          setupFiles: ["./src/test/setup.ts", "./src/test/node.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "dom",
          environment: "jsdom",
          include: ["src/**/*.dom.test.ts"],
          setupFiles: ["./src/test/setup.ts", "./src/test/dom.ts"],
        },
      },
    ],
    coverage: {
      ...sharedTest.coverage,
      // Two floors, each what the suite measured, rounded down: the whole of
      // `src`, where most components are proved in the browser suite rather
      // than mounted here, and the `.ts` files alone — the actions, the routes,
      // `src/lib`, the offline queue — which counting the components must not
      // lower unseen.
      include: ["src/**/*.{ts,tsx}"],
      // Test support, not source: the fakes a test builds its world from.
      exclude: [...sharedTest.coverage.exclude, "src/test/**"],
      thresholds: {
        lines: 41,
        functions: 29,
        statements: 42,
        branches: 33,
        "src/**/*.ts": {
          lines: 84,
          functions: 78,
          statements: 83,
          branches: 82,
        },
      },
    },
  },
});
