import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { businessDay } from "../test/arbitraries";
import { addDays, dayCount } from "./arithmetic";
import { MOST_TREND_BARS, trendBuckets } from "./trend";

/** The bars of any period up to forty years, not the handful an example names. */
describe("the bars of a trend", () => {
  // Up to forty years of buckets under v8 coverage: keep a generous budget so
  // a loaded `pnpm check` does not flake on the wall clock.
  it("cover every day of the period once, in order, within the bars a phone can label", () => {
    fc.assert(
      fc.property(businessDay, fc.integer({ min: 0, max: 14_600 }), (from, span) => {
        const to = addDays(from, span);
        const { granularity, buckets } = trendBuckets(from, to);

        expect(buckets[0]?.from).toBe(from);
        expect(buckets.at(-1)?.to).toBe(to);
        buckets.forEach((bucket, index) => {
          expect(bucket.start <= bucket.from && bucket.from <= bucket.to).toBe(true);
          if (index > 0) expect(bucket.from).toBe(addDays(buckets[index - 1]!.to, 1));
          // Only the first bar can start after its unit does.
          if (index > 0) expect(bucket.from).toBe(bucket.start);
        });
        const days = buckets.reduce(
          (total, bucket) => total + dayCount(bucket.from, bucket.to) + 1,
          0,
        );
        expect(days).toBe(span + 1);

        if (granularity !== "year") {
          expect(buckets.length).toBeLessThanOrEqual(MOST_TREND_BARS[granularity]);
        }
      }),
    );
  }, 20_000);
});
