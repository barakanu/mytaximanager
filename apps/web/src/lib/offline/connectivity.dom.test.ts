import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@/test/render";
import { reportReachability, resetConnectivityForTests } from "./connectivity";
import { useConnectivity } from "./use-connectivity";

/**
 * What the badge and the forms read about the network, as the browser moves
 * between online and offline and requests find the application or do not.
 */

function online(value: boolean) {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(value);
}

afterEach(() => {
  vi.restoreAllMocks();
  resetConnectivityForTests();
});

describe("useConnectivity", () => {
  it("follows the browser going offline and coming back", async () => {
    online(true);
    const { result } = await renderHook(() => useConnectivity(), undefined);
    expect(result.current).toEqual({ connection: "online", reachable: true });

    online(false);
    await act(async () => void window.dispatchEvent(new Event("offline")));
    expect(result.current.connection).toBe("offline");

    online(true);
    await act(async () => void window.dispatchEvent(new Event("online")));
    expect(result.current.connection).toBe("online");
  });

  it("says the application is unreachable once a request found nothing, until the network returns", async () => {
    online(true);
    const { result } = await renderHook(() => useConnectivity(), undefined);

    await act(async () => reportReachability(false));
    expect(result.current).toEqual({ connection: "online", reachable: false });

    // A network that has just come back is presumed to lead here: the last
    // verdict was about the one that went away.
    await act(async () => void window.dispatchEvent(new Event("online")));
    expect(result.current).toEqual({ connection: "online", reachable: true });
  });

  it("stops listening to the browser once nobody reads it", async () => {
    online(true);
    const added = vi.spyOn(window, "addEventListener");
    const removed = vi.spyOn(window, "removeEventListener");
    const first = await renderHook(() => useConnectivity(), undefined);
    const second = await renderHook(() => useConnectivity(), undefined);
    // One pair of listeners for the tab, however many read it.
    expect(added.mock.calls.filter(([type]) => type === "online")).toHaveLength(1);

    await first.unmount();
    expect(removed.mock.calls.filter(([type]) => type === "online")).toHaveLength(0);
    await second.unmount();
    expect(removed.mock.calls.filter(([type]) => type === "online")).toHaveLength(1);
  });
});
