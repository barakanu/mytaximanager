import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@/test/render";
import { useWakeWhenDue } from "./use-wake-when-due";

/**
 * The queue's alarm clock.
 *
 * A backoff running out and an undo window closing make the queue sendable
 * with nothing in the browser announcing it. Without this timer an entry held
 * back after a 502 waits for the manager to lock and unlock the phone.
 */

const NOW = Date.UTC(2026, 8, 26, 9, 0, 0);

function online(value: boolean) {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(value);
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  online(true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useWakeWhenDue", () => {
  it("drains a little past the moment, not on it and not before", async () => {
    const drain = vi.fn();
    await renderHook(({ at }) => useWakeWhenDue(at, drain), { at: NOW + 2_000 });

    await act(() => vi.advanceTimersByTimeAsync(2_000));
    // On the boundary the item still reads as held back; see `wakeDelayMs`.
    expect(drain).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(drain).toHaveBeenCalledTimes(1);
  });

  it("waits for the network to come back rather than drain into nothing", async () => {
    online(false);
    const drain = vi.fn();
    await renderHook(({ at }) => useWakeWhenDue(at, drain), { at: NOW + 1_000 });

    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(drain).not.toHaveBeenCalled();
  });

  it("sets its timer again for a new moment, and none for no moment", async () => {
    const drain = vi.fn();
    const hook = await renderHook(({ at }) => useWakeWhenDue(at, drain), {
      at: NOW + 10_000,
    } as { at: number | null });

    // A sooner moment replaces the later one: only the sooner fires.
    await hook.rerender({ at: NOW + 1_000 });
    await act(() => vi.advanceTimersByTimeAsync(1_050));
    expect(drain).toHaveBeenCalledTimes(1);

    await hook.rerender({ at: null });
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(drain).toHaveBeenCalledTimes(1);
  });

  it("sets nothing off once the screen holding it is gone", async () => {
    const drain = vi.fn();
    const hook = await renderHook(({ at }) => useWakeWhenDue(at, drain), { at: NOW + 1_000 });

    await hook.unmount();
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(drain).not.toHaveBeenCalled();
  });
});
