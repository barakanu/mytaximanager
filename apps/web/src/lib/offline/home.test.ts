import { describe, expect, it, vi } from "vitest";
import { memoryStore, refusingStore, stubStorageEvents } from "@/test/device-storage";
import { homeFor, onHomeChange, rememberHome, rememberedHome } from "./home";

describe("homeFor", () => {
  it("sends a manager to the day and a partner to the overview", () => {
    expect(homeFor("MANAGER")).toBe("/today");
    expect(homeFor("PARTNER")).toBe("/dashboard");
  });
});

describe("rememberedHome", () => {
  it("is nothing on a device nobody has signed in on", () => {
    expect(rememberedHome(memoryStore())).toBeNull();
  });

  it("is what the last sign-in wrote down", () => {
    const store = memoryStore();
    rememberHome("/dashboard", store);
    expect(rememberedHome(store)).toBe("/dashboard");
    rememberHome("/today", store);
    expect(rememberedHome(store)).toBe("/today");
  });

  it("reads anything that is not a home as nothing", () => {
    const store = memoryStore();
    store.setItem("mtm.offline.home", "/settings");
    expect(rememberedHome(store)).toBeNull();
  });

  it("falls back, and nothing else, where the browser refuses storage", () => {
    expect(() => rememberHome("/today", refusingStore)).not.toThrow();
    expect(rememberedHome(refusingStore)).toBeNull();
    expect(() => rememberHome("/today", null)).not.toThrow();
    expect(rememberedHome(null)).toBeNull();
  });
});

describe("onHomeChange", () => {
  it("hears another tab write the home down, and nothing else", () => {
    const fire = stubStorageEvents();
    const heard = vi.fn();
    const stop = onHomeChange(heard);
    fire({ key: "mtm.offline.settledAt", newValue: "5000" });
    expect(heard).not.toHaveBeenCalled();
    fire({ key: "mtm.offline.home", newValue: "/dashboard" });
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    fire({ key: "mtm.offline.home", newValue: "/today" });
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("listens to nothing where there is no window: the server render", () => {
    expect(() => onHomeChange(() => undefined)()).not.toThrow();
  });
});
