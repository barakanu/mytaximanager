import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ensurePersistentStorage,
  resetStorageDurabilityForTests,
  storageDurability,
} from "./storage-persistence";

afterEach(() => {
  resetStorageDurabilityForTests();
});

describe("ensurePersistentStorage", () => {
  it("is unsupported when the Storage API is missing", async () => {
    expect(await ensurePersistentStorage(undefined)).toBe("unsupported");
    expect(storageDurability()).toBe("unsupported");
  });

  it("skips persist when the origin is already persistent", async () => {
    const persist = vi.fn(async () => true);
    const storage = {
      persist,
      persisted: vi.fn(async () => true),
    };
    expect(await ensurePersistentStorage(storage)).toBe("persistent");
    expect(persist).not.toHaveBeenCalled();
  });

  it("records a grant and a refusal without throwing", async () => {
    expect(
      await ensurePersistentStorage({
        persist: async () => true,
        persisted: async () => false,
      }),
    ).toBe("persistent");
    resetStorageDurabilityForTests();
    expect(
      await ensurePersistentStorage({
        persist: async () => false,
        persisted: async () => false,
      }),
    ).toBe("best-effort");
  });

  it("asks only once even when called again", async () => {
    const persist = vi.fn(async () => true);
    const storage = {
      persist,
      persisted: vi.fn(async () => false),
    };
    await ensurePersistentStorage(storage);
    await ensurePersistentStorage(storage);
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it("treats a thrown persist as best-effort", async () => {
    expect(
      await ensurePersistentStorage({
        persist: async () => {
          throw new Error("SecurityError");
        },
        persisted: async () => false,
      }),
    ).toBe("best-effort");
  });
});
