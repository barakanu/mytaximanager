import { defineConfig } from "vitest/config";
import { sharedTest } from "../../vitest.shared.mjs";

export default defineConfig({
  test: {
    ...sharedTest,
    coverage: {
      ...sharedTest.coverage,
      exclude: [
        ...sharedTest.coverage.exclude,
        "src/security/index.ts",
        "src/i18n/index.ts",
        "src/observability/index.ts",
        "src/storage/index.ts",
        "scripts/**",
      ],
      thresholds: {
        // Floors from the former packages, rounded to the weakest facet.
        lines: 91,
        functions: 92,
        statements: 90,
        branches: 86,
      },
    },
  },
});
