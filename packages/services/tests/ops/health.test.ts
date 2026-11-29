import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FakeObjectStore } from "@mtm/platform/storage/testing";
import { readiness, resetStorageProbeCache } from "../../src/ops/health";
import { resetDatabase } from "../support/helpers";

/**
 * Whether the process may take traffic: the database answers, and the object
 * store is reported without failing the check — asked once per interval, not
 * once per caller.
 */

const store = new FakeObjectStore();

beforeAll(async () => {
  await store.start();
});

afterAll(async () => {
  await store.stop();
});

beforeEach(async () => {
  await resetDatabase();
  store.reset();
  resetStorageProbeCache();
});

describe("readiness", () => {
  it("reports the database reachable, the store answering and nothing stuck", async () => {
    expect(await readiness()).toEqual({
      ok: true,
      database: true,
      storage: true,
      stuckObjectDeletions: 0,
    });
  });

  it("asks the store once for a burst of checks and reuses the verdict", async () => {
    // A container runtime hits this on a timer and a load balancer hits it on
    // every instance. One request per probe to a second service is a way to
    // take that service down by asking often enough whether it is up.
    const first = await Promise.all(Array.from({ length: 5 }, () => readiness()));
    for (let i = 0; i < 20; i += 1) await readiness();

    expect(store.requests).toHaveLength(1);
    expect(first.every((status) => status.storage === true)).toBe(true);
  });
});
