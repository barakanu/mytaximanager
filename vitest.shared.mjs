/**
 * What every workspace's `vitest.config.ts` shares.
 *
 * Ten configs held the same eighteen lines, so a decision taken once — v8
 * coverage, the two reporters, no `it.only`, no globals — was written ten times
 * and drifted in three. Each workspace now spreads `sharedTest` and states only
 * what is its own: an environment, setup files, a database, the files coverage
 * is measured over, and the floor it has measured.
 *
 * Spread rather than `mergeConfig`, which concatenates arrays: a workspace that
 * means "measure these five files and no others" (the worker) would otherwise
 * get the shared glob plus its five. A spread replaces, which is what reading
 * the file suggests it does.
 *
 * Coverage is measured over the whole of `src` rather than over whatever a suite
 * happens to load, so a new module nobody tests lowers the number instead of
 * hiding behind it. A test file and a type declaration are not source; a barrel
 * is excluded by the packages that have one, since not every `index.ts` here is
 * one (`@mtm/platform/observability`'s is the implementation).
 */

export const sharedTest = {
  environment: "node",
  // A focused test left in (`it.only`) would pass the suite on one case.
  allowOnly: false,
  globals: false,
  // Every `vi.stubEnv` is undone before the next test starts, so a variable a
  // test set cannot reach another, whichever order the files run in. Tests
  // change the environment through `vi.stubEnv` and nothing else
  // (`mtm/tests-stub-env`), and restore nothing by hand.
  unstubEnvs: true,
  include: ["src/**/*.test.ts"],
  coverage: {
    provider: "v8",
    reporter: ["text", "json-summary"],
    include: ["src/**/*.{ts,tsx}"],
    exclude: ["src/**/*.test.{ts,tsx}", "src/**/*.d.ts"],
  },
};
