import { describe, expect, it, vi } from "vitest";
import { memoryStore, refusingStore, stubStorageEvents } from "@/test/device-storage";
import { markSettled, onSettledElsewhere, settledSince } from "./settled-at";

describe("settledSince", () => {
  it("is false on a device nothing has left yet", () => {
    expect(settledSince(1_000, memoryStore())).toBe(false);
  });

  it("is true for a page requested before the entry landed", () => {
    const store = memoryStore();
    markSettled(5_000, store);
    expect(settledSince(4_999, store)).toBe(true);
    // The same millisecond: the render may still have read first.
    expect(settledSince(5_000, store)).toBe(true);
  });

  it("is false for a page requested after it: that page was rendered with the entry", () => {
    const store = memoryStore();
    markSettled(5_000, store);
    expect(settledSince(5_001, store)).toBe(false);
  });

  it("keeps the latest moment only", () => {
    const store = memoryStore();
    markSettled(5_000, store);
    markSettled(9_000, store);
    expect(settledSince(8_000, store)).toBe(true);
  });

  it("reads something that is not a moment as nothing", () => {
    const store = memoryStore();
    store.setItem("mtm.offline.settledAt", "yesterday");
    expect(settledSince(0, store)).toBe(false);
  });

  it("loses the second look, and nothing else, where the browser refuses storage", () => {
    expect(() => markSettled(5_000, refusingStore)).not.toThrow();
    expect(settledSince(0, refusingStore)).toBe(false);
    expect(() => markSettled(5_000, null)).not.toThrow();
    expect(settledSince(0, null)).toBe(false);
  });
});

describe("onSettledElsewhere", () => {
  it("hears another tab settle an entry, and nothing else", () => {
    const fire = stubStorageEvents();
    const heard = vi.fn();
    const stop = onSettledElsewhere(heard);
    fire({ key: "mtm.offline.home", newValue: "/today" });
    fire({ key: "mtm.offline.settledAt", newValue: null });
    expect(heard).not.toHaveBeenCalled();
    fire({ key: "mtm.offline.settledAt", newValue: "5000" });
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    fire({ key: "mtm.offline.settledAt", newValue: "6000" });
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("listens to nothing where there is no window: the server render", () => {
    expect(() => onSettledElsewhere(() => undefined)()).not.toThrow();
  });
});
