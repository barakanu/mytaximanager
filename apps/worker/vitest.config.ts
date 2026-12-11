import { defineConfig } from "vitest/config";
import { sharedTest } from "../../vitest.shared.mjs";

export default defineConfig({
  test: {
    ...sharedTest,
    coverage: {
      ...sharedTest.coverage,
      // Named rather than globbed, and held to 100%: these decide when a job
      // runs, whether it runs twice, whether anyone hears that it stopped, and
      // how the process boots and stops around them. `main.ts` is left out on
      // purpose: what remains there is the environment, the services each job
      // calls, `fetch` and `process.exit` handed to `worker.ts`, and a start on
      // import — measuring it would measure mocks of all of those. The image
      // runs it; `healthcheck.ts` is the image's own probe, the same kind.
      include: [
        "src/schedule.ts",
        "src/runner.ts",
        "src/leadership.ts",
        "src/liveness.ts",
        "src/worker.ts",
      ],
      thresholds: {
        lines: 100,
        functions: 100,
        statements: 100,
        branches: 100,
      },
    },
  },
});
