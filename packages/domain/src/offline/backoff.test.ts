import { describe, expect, it } from "vitest";
import {
  earliestAttemptAt,
  flushDelayMs,
  isFlushDeferred,
  isHeldForUndo,
  nextAttemptAmong,
  soonerWake,
  wakeDelayMs,
} from "./backoff";

describe("flushDelayMs", () => {
  it("does not delay a fresh queue", () => {
    expect(flushDelayMs(0)).toBe(0);
  });

  it("grows with attempts and caps", () => {
    expect(flushDelayMs(1)).toBe(2_000);
    expect(flushDelayMs(2)).toBe(8_000);
    expect(flushDelayMs(3)).toBe(30_000);
    expect(flushDelayMs(4)).toBe(120_000);
    expect(flushDelayMs(99)).toBe(120_000);
  });
});

describe("isFlushDeferred", () => {
  it("is false when no retry is scheduled", () => {
    expect(isFlushDeferred({})).toBe(false);
  });

  it("is true before nextRetryAt and false after", () => {
    expect(isFlushDeferred({ nextRetryAt: 1_000 }, 500)).toBe(true);
    expect(isFlushDeferred({ nextRetryAt: 1_000 }, 1_000)).toBe(false);
    expect(isFlushDeferred({ nextRetryAt: 1_000 }, 1_001)).toBe(false);
  });

  it("holds an entry back until the later of its backoff and its undo window", () => {
    expect(isFlushDeferred({ nextRetryAt: 1_000, holdUntil: 3_000 }, 2_000)).toBe(true);
    expect(isFlushDeferred({ nextRetryAt: 3_000, holdUntil: 1_000 }, 2_000)).toBe(true);
    expect(isFlushDeferred({ nextRetryAt: 1_000, holdUntil: 3_000 }, 3_000)).toBe(false);
  });
});

describe("isHeldForUndo", () => {
  it("is true only while the undo window is still open", () => {
    expect(isHeldForUndo({}, 1_000)).toBe(false);
    expect(isHeldForUndo({ holdUntil: 2_000 }, 1_000)).toBe(true);
    expect(isHeldForUndo({ holdUntil: 2_000 }, 2_000)).toBe(false);
  });

  it("is not a backoff: an entry waiting on a retry is not held", () => {
    const backedOff: { nextRetryAt: number; holdUntil?: number } = { nextRetryAt: 2_000 };
    expect(isHeldForUndo(backedOff, 1_000)).toBe(false);
  });
});

describe("earliestAttemptAt", () => {
  it("is null when nothing holds the item back", () => {
    expect(earliestAttemptAt({})).toBeNull();
  });

  it("is the later of the backoff and the undo window: both must be over", () => {
    expect(earliestAttemptAt({ nextRetryAt: 1_000 })).toBe(1_000);
    expect(earliestAttemptAt({ holdUntil: 2_000 })).toBe(2_000);
    expect(earliestAttemptAt({ nextRetryAt: 1_000, holdUntil: 2_000 })).toBe(2_000);
    expect(earliestAttemptAt({ nextRetryAt: 3_000, holdUntil: 2_000 })).toBe(3_000);
  });
});

describe("nextAttemptAmong", () => {
  it("is the first moment still ahead", () => {
    expect(nextAttemptAmong([5_000, 3_000, 4_000], 1_000)).toBe(3_000);
  });

  it("passes over moments already gone, and what holds nothing back", () => {
    expect(nextAttemptAmong([500, null, undefined, 4_000, 1_000], 1_000)).toBe(4_000);
  });

  it("is null when nothing is ahead", () => {
    expect(nextAttemptAmong([], 1_000)).toBeNull();
    expect(nextAttemptAmong([null, 999, 1_000], 1_000)).toBeNull();
  });
});

describe("soonerWake", () => {
  it("keeps the sooner of two moments still ahead", () => {
    expect(soonerWake(5_000, 3_000, 1_000)).toBe(3_000);
    expect(soonerWake(3_000, 5_000, 1_000)).toBe(3_000);
  });

  it("takes the new moment when none is held, or the one held has passed", () => {
    expect(soonerWake(null, 5_000, 1_000)).toBe(5_000);
    expect(soonerWake(900, 5_000, 1_000)).toBe(5_000);
    expect(soonerWake(1_000, 5_000, 1_000)).toBe(5_000);
  });
});

describe("wakeDelayMs", () => {
  it("still waits out the margin for a moment already past", () => {
    expect(wakeDelayMs(1_000, 5_000)).toBe(50);
  });

  it("waits until the moment, and a little past it", () => {
    expect(wakeDelayMs(5_000, 1_000)).toBe(4_050);
  });
});
