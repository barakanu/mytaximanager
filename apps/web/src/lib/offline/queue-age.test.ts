import { describe, expect, it } from "vitest";
import { oldestPendingQueuedAt, queueIsStale, STALE_QUEUE_MS } from "./queue-age";

const ADA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const GRACE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("oldestPendingQueuedAt", () => {
  it("ignores other accounts, refusals, and an empty queue", () => {
    expect(oldestPendingQueuedAt([], [], ADA)).toBeNull();
    expect(
      oldestPendingQueuedAt(
        [
          { queuedAt: 10, ownerId: GRACE },
          { queuedAt: 5, ownerId: ADA, rejectedReasonKey: "sync.unanswered" },
        ],
        [{ queuedAt: 1, ownerId: ADA, refused: true }],
        ADA,
      ),
    ).toBeNull();
  });

  it("takes the earliest waiting entry or photograph for this account", () => {
    expect(
      oldestPendingQueuedAt(
        [
          { queuedAt: 40, ownerId: ADA },
          { queuedAt: 10, ownerId: ADA },
        ],
        [{ queuedAt: 20, ownerId: ADA, refused: false }],
        ADA,
      ),
    ).toBe(10);
    expect(oldestPendingQueuedAt([], [{ queuedAt: 7, ownerId: ADA, refused: false }], ADA)).toBe(7);
  });
});

describe("queueIsStale", () => {
  it("is false with nothing waiting, and true only past the day threshold", () => {
    const now = 1_000_000_000;
    expect(queueIsStale(null, now)).toBe(false);
    expect(queueIsStale(now - STALE_QUEUE_MS + 1, now)).toBe(false);
    expect(queueIsStale(now - STALE_QUEUE_MS, now)).toBe(true);
  });
});
