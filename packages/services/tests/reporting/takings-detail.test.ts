import { beforeEach, describe, expect, it } from "vitest";
import { toBusinessDay } from "@mtm/domain";
import { voidRevenue } from "../../src/documents/revenues";
import { dashboardSummary } from "../../src/reporting/dashboard";
import { takingsDetail } from "../../src/reporting/takings-detail";
import { createManager, createMotorcycle, resetDatabase, takings } from "../support/helpers";
import { TODAY } from "../support/clock";

/**
 * The takings of a period, a day at a time, for the two screens that show
 * them — and only for those: the figures the dashboard reads carry no row.
 */

const MONDAY = toBusinessDay("2026-08-31");
const TUESDAY = toBusinessDay("2026-09-01");

beforeEach(async () => {
  await resetDatabase();
});

describe("the takings detail", () => {
  it("lists the live takings of one motorcycle, or of all, by day", async () => {
    const manager = await createManager();
    const first = await createMotorcycle({ number: 1 });
    const second = await createMotorcycle({ number: 2 });
    const tuesday = await takings(manager, first.id, TUESDAY, 4_000, "RAIN");
    const monday = await takings(manager, first.id, MONDAY);
    await takings(manager, second.id, MONDAY);
    const voided = await takings(manager, second.id, TUESDAY);
    await voidRevenue(voided.id, "wrong motorcycle", manager);

    const ofFirst = await takingsDetail(MONDAY, TUESDAY, first.id);
    expect(ofFirst.map((row) => [row.id, row.day, row.amount])).toEqual([
      [monday.id, MONDAY, monday.amount],
      [tuesday.id, TUESDAY, 4_000],
    ]);
    const all = await takingsDetail(MONDAY, TUESDAY);
    expect(all.map((row) => row.motorcycleId).sort()).toEqual(
      [first.id, first.id, second.id].sort(),
    );
    expect(await takingsDetail(TUESDAY, TUESDAY, second.id)).toEqual([]);
  });

  it("is not carried by the figures the dashboard reads", async () => {
    await createMotorcycle({ number: 1 });
    const today = TODAY;
    const summary = await dashboardSummary(today, MONDAY, today);
    expect(summary.performance).not.toHaveProperty("revenues");
  });
});
