import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestDrain } from "@mtm/domain/offline/drain-request";
import { renderHook } from "@/test/render";
import { useDrainTriggers } from "./use-drain-triggers";

/**
 * When a drain runs. The queue's decisions are proven against an IndexedDB;
 * these are the moments that set them off — and that the queue is not left
 * waiting for a moment that already came.
 */

function online(value: boolean) {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(value);
}

function visibility(state: DocumentVisibilityState) {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  online(true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useDrainTriggers", () => {
  it("drains once when the page mounts with a network, and not without one", async () => {
    const drain = vi.fn();
    await renderHook(() => useDrainTriggers(drain), undefined);
    expect(drain).toHaveBeenCalledTimes(1);

    online(false);
    const offline = vi.fn();
    await renderHook(() => useDrainTriggers(offline), undefined);
    expect(offline).not.toHaveBeenCalled();
  });

  it("drains when the network comes back, and when the tab comes back into view", async () => {
    online(false);
    const drain = vi.fn();
    await renderHook(() => useDrainTriggers(drain), undefined);

    online(true);
    await act(async () => void window.dispatchEvent(new Event("online")));
    expect(drain).toHaveBeenCalledTimes(1);

    // The `online` event does not always follow a sleep or a network handover.
    await act(async () => visibility("visible"));
    expect(drain).toHaveBeenCalledTimes(2);
    // Hidden, or visible with no network: nothing to send it on.
    await act(async () => visibility("hidden"));
    online(false);
    await act(async () => visibility("visible"));
    expect(drain).toHaveBeenCalledTimes(2);
  });

  it("runs the drain a control asks for, with what it asked", async () => {
    const drain = vi.fn();
    await renderHook(() => useDrainTriggers(drain), undefined);
    drain.mockClear();

    await act(async () => requestDrain({ force: true }));
    expect(drain).toHaveBeenCalledWith({ force: true });
  });

  it("listens to nothing when not enabled, and to nothing once unmounted", async () => {
    const idle = vi.fn();
    await renderHook(() => useDrainTriggers(idle, false), undefined);
    const drain = vi.fn();
    const hook = await renderHook(() => useDrainTriggers(drain), undefined);
    await hook.unmount();
    drain.mockClear();

    await act(async () => {
      window.dispatchEvent(new Event("online"));
      requestDrain();
    });
    expect(idle).not.toHaveBeenCalled();
    expect(drain).not.toHaveBeenCalled();
  });
});
