import { afterEach, describe, expect, it, vi } from "vitest";
import { readConnectivity, reportReachability, resetConnectivityForTests } from "./connectivity";

/**
 * One answer to "can this device reach the application", for the badge and
 * the forms alike. Two facts from two sources: the browser's, and the last
 * request's.
 */

afterEach(() => {
  resetConnectivityForTests();
});

describe("readConnectivity", () => {
  it("assumes a network that leads here until something says otherwise", () => {
    vi.stubGlobal("navigator", {});
    expect(readConnectivity()).toEqual({ connection: "online", reachable: true });
  });

  it("reads the browser for whether there is a network, and the last request for where it leads", () => {
    vi.stubGlobal("navigator", { onLine: false });
    expect(readConnectivity()).toEqual({ connection: "offline", reachable: true });

    vi.stubGlobal("navigator", { onLine: true });
    reportReachability(false);
    expect(readConnectivity()).toEqual({ connection: "online", reachable: false });

    reportReachability(true);
    expect(readConnectivity()).toEqual({ connection: "online", reachable: true });
  });

  it("hands back the same object while nothing has changed", () => {
    // `useSyncExternalStore` renders again on every new snapshot: a fresh
    // object on every read would re-render every badge on every read.
    vi.stubGlobal("navigator", { onLine: true });
    const first = readConnectivity();
    reportReachability(true);
    expect(readConnectivity()).toBe(first);

    reportReachability(false);
    const second = readConnectivity();
    expect(second).not.toBe(first);
    expect(readConnectivity()).toBe(second);
  });
});
