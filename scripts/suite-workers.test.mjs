import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { endToEndWorkers, servicesIntegrationWorkers, suiteWorkerCount } from "./suite-workers.ts";

describe("suiteWorkerCount", () => {
  it("honours MTM_TEST_WORKERS", () => {
    const previous = process.env.MTM_TEST_WORKERS;
    process.env.MTM_TEST_WORKERS = "3";
    try {
      assert.equal(suiteWorkerCount(8), 3);
      assert.equal(servicesIntegrationWorkers(), 3);
      assert.equal(endToEndWorkers(), 3);
    } finally {
      if (previous === undefined) delete process.env.MTM_TEST_WORKERS;
      else process.env.MTM_TEST_WORKERS = previous;
    }
  });

  it("refuses a zero or a fraction", () => {
    const previous = process.env.MTM_TEST_WORKERS;
    process.env.MTM_TEST_WORKERS = "0";
    try {
      assert.throws(() => suiteWorkerCount(8), /positive integer/);
    } finally {
      if (previous === undefined) delete process.env.MTM_TEST_WORKERS;
      else process.env.MTM_TEST_WORKERS = previous;
    }
  });
});
