import { afterEach, describe, expect, it, vi } from "vitest";
import { currentFleetId, enterFleet, runWithFleet, setFleetIdResolver } from "./fleet-session";

afterEach(() => {
  setFleetIdResolver(undefined);
});

describe("fleet session", () => {
  it("prefers AsyncLocalStorage over an installed resolver", () => {
    setFleetIdResolver(() => "resolver-fleet");
    expect(currentFleetId()).toBe("resolver-fleet");
    runWithFleet("als-fleet", () => {
      expect(currentFleetId()).toBe("als-fleet");
    });
    expect(currentFleetId()).toBe("resolver-fleet");
  });

  it("enterFleet is visible to currentFleetId in the same chain", () => {
    enterFleet("entered");
    expect(currentFleetId()).toBe("entered");
  });

  it("keeps one ALS on globalThis across a module reload", async () => {
    const slot = globalThis as { __mtmFleetAls?: object };
    const before = slot.__mtmFleetAls;
    expect(before).toBeDefined();

    enterFleet("shared");
    vi.resetModules();
    const again = await import("./fleet-session");

    expect(slot.__mtmFleetAls).toBe(before);
    expect(again.currentFleetId()).toBe("shared");
    again.setFleetIdResolver(() => "via-resolver");
    // ALS still wins while this chain holds "shared".
    expect(again.currentFleetId()).toBe("shared");
    again.setFleetIdResolver(undefined);
  });
});
