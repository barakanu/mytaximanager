import { defineConfig } from "vitest/config";
import { sharedTest } from "../../vitest.shared.mjs";

export default defineConfig({
  test: {
    ...sharedTest,
    // The schema's own guarantees are tested beside the schema.
    include: ["prisma/**/*.test.ts", "src/**/*.test.ts"],
    coverage: {
      ...sharedTest.coverage,
      // Measured over what this suite loads, not the whole of `src`: the
      // owner's tools are driven by the services suite and the scripts, which
      // measure them. The floor is what was measured, rounded down.
      include: undefined,
      thresholds: {
        lines: 65,
        functions: 71,
        statements: 69,
        branches: 76,
      },
    },
  },
});
