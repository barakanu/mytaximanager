import { afterEach, describe, expect, it, vi } from "vitest";
import {
  acceptInstallOffer,
  installOffer,
  listenForInstallOffer,
  resetInstallOfferForTests,
  setInstallOfferForTests,
} from "./install-offer";

afterEach(() => {
  resetInstallOfferForTests();
});

describe("install offer", () => {
  it("captures beforeinstallprompt once and spends it on accept", async () => {
    const listeners = new Map<string, Set<(event: Event) => void>>();
    const target = {
      addEventListener: (type: string, listener: (event: Event) => void) => {
        const set = listeners.get(type) ?? new Set();
        set.add(listener);
        listeners.set(type, set);
      },
      removeEventListener: (type: string, listener: (event: Event) => void) => {
        listeners.get(type)?.delete(listener);
      },
    };

    const stopFirst = listenForInstallOffer(target);
    const stopSecond = listenForInstallOffer(target); // ref-counted; one window listener

    const prompt = vi.fn(async () => undefined);
    const event = {
      type: "beforeinstallprompt",
      preventDefault: vi.fn(),
      prompt,
      userChoice: Promise.resolve({ outcome: "accepted" as const }),
    };
    expect(listeners.get("beforeinstallprompt")?.size).toBe(1);
    for (const listener of listeners.get("beforeinstallprompt") ?? []) {
      listener(event as unknown as Event);
    }
    expect(event.preventDefault).toHaveBeenCalled();
    expect(installOffer()).not.toBeNull();

    await expect(acceptInstallOffer()).resolves.toBe("accepted");
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(installOffer()).toBeNull();
    await expect(acceptInstallOffer()).resolves.toBeNull();

    stopFirst();
    expect(listeners.get("beforeinstallprompt")?.size).toBe(1);
    stopSecond();
    expect(listeners.get("beforeinstallprompt")?.size).toBe(0);
  });

  it("clears the offer when the app is installed", () => {
    setInstallOfferForTests({
      prompt: async () => undefined,
      userChoice: Promise.resolve({ outcome: "accepted" }),
    });
    const listeners = new Map<string, Set<(event: Event) => void>>();
    const target = {
      addEventListener: (type: string, listener: (event: Event) => void) => {
        const set = listeners.get(type) ?? new Set();
        set.add(listener);
        listeners.set(type, set);
      },
      removeEventListener: (type: string, listener: (event: Event) => void) => {
        listeners.get(type)?.delete(listener);
      },
    };
    listenForInstallOffer(target);
    for (const listener of listeners.get("appinstalled") ?? []) {
      listener(new Event("appinstalled"));
    }
    expect(installOffer()).toBeNull();
  });
});
