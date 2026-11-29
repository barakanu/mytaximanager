import { defineConfig } from "vitest/config";
import { sharedTest } from "../../vitest.shared.mjs";

export default defineConfig({
  test: {
    ...sharedTest,
    coverage: {
      ...sharedTest.coverage,
      // The two barrels re-export and hold no code of their own.
      exclude: [...sharedTest.coverage.exclude, "src/index.ts", "src/validation/index.ts"],
      thresholds: {
        // Pure and small, and a regression here loses money. The floor is what
        // was measured, rounded down.
        lines: 99,
        functions: 98,
        statements: 98,
        branches: 96,
      },
    },
  },
});
