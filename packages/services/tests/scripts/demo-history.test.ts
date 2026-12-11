import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EXAMPLE_TERMS } from "@mtm/domain";
import {
  WRITTEN_AGAINST,
  generateHistory,
  renderHistory,
} from "../../scripts/demo/generate-history";
import { HISTORY } from "../../scripts/demo/plan";

/**
 * Where the demo history comes from.
 *
 * `scripts/demo/history.json` is committed, and what it holds must be provably
 * invented: it is the output of `scripts/demo/generate-history.ts`, a seeded
 * generator that reads nothing, and of nothing else. This suite is that proof
 * — a figure edited by hand, or a file from anywhere else, fails here. Whether
 * the replay can use the history is `demo-plan.test.ts`.
 */
const committed = readFileSync(new URL("../../scripts/demo/history.json", import.meta.url), "utf8");

describe("the demo history's generator", () => {
  it("is where the committed history comes from, byte for byte", () => {
    expect(renderHistory(generateHistory())).toBe(committed);
  });

  it("draws nothing outside its seed: the same seed, the same history; another, another", () => {
    expect(generateHistory()).toEqual(generateHistory());
    expect(generateHistory(1)).toEqual(generateHistory(1));
    expect(generateHistory(1)).not.toEqual(generateHistory(2));
  });

  it("writes a file that reads back as what was generated", () => {
    const generated = generateHistory();
    expect(JSON.parse(renderHistory(generated))).toEqual(generated);
  });

  it("is the history the replay reads", () => {
    const { takings, ...rest } = generateHistory();
    expect(HISTORY).toEqual({
      ...rest,
      takings: takings.map(([offset, motorcycle, share]) => ({ offset, motorcycle, share })),
    });
  });

  it("is written against the terms the demo is replayed under", () => {
    expect(WRITTEN_AGAINST).toEqual({
      workingDays: EXAMPLE_TERMS.pegged.workingDays,
      dailyTarget: EXAMPLE_TERMS.pegged.defaultDailyTarget,
      maintenanceShare: EXAMPLE_TERMS.pegged.defaultMaintenanceShare,
    });
  });

  it("tells of about nine months and a fleet grown from one motorcycle to six", () => {
    const { spanDays, fleet } = generateHistory();
    expect(spanDays).toBeGreaterThanOrEqual(260);
    expect(spanDays).toBeLessThanOrEqual(290);
    expect(fleet.map((bike) => bike.number)).toEqual([1, 2, 3, 4, 5, 6]);
    // One purchase at a time, each later than the one before.
    const bought = fleet.map((bike) => bike.acquiredOffset);
    expect(bought).toEqual(bought.toSorted((a, b) => a - b));
    expect(new Set(bought).size).toBe(fleet.length);
  });
});
