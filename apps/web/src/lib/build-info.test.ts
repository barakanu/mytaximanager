import { afterEach, describe, expect, it, vi } from "vitest";

describe("getBuildInfo", () => {
  afterEach(() => {
    vi.resetModules();
  });

  it("reads the baked env values and shortens the commit", async () => {
    vi.stubEnv("MTM_BUILD_VERSION", "1.2.3");
    vi.stubEnv("MTM_BUILD_COMMIT", "abcdef0123456789");
    vi.stubEnv("MTM_BUILD_LICENSE", "MIT");
    vi.stubEnv("MTM_BUILD_TIME", "2026-09-26T08:00:00.000Z");
    vi.stubEnv("MTM_BUILD_SOURCE_URL", "https://code.example.com/books/tree/abcdef0123456789");

    const { getBuildInfo } = await import("./build-info");
    expect(getBuildInfo()).toEqual({
      version: "1.2.3",
      commit: "abcdef0123456789",
      commitShort: "abcdef0",
      license: "MIT",
      builtAt: "2026-09-26T08:00:00.000Z",
      sourceUrl: "https://code.example.com/books/tree/abcdef0123456789",
    });
  });

  it("links no source when the build baked none in", async () => {
    // next.config bakes an empty string when the resolver found nothing.
    vi.stubEnv("MTM_BUILD_SOURCE_URL", "");

    const { getBuildInfo } = await import("./build-info");
    expect(getBuildInfo().sourceUrl).toBeNull();
  });

  it("keeps an unknown commit as-is", async () => {
    vi.stubEnv("MTM_BUILD_VERSION", "0.3.0");
    vi.stubEnv("MTM_BUILD_COMMIT", "unknown");
    vi.stubEnv("MTM_BUILD_LICENSE", "MIT");
    vi.stubEnv("MTM_BUILD_TIME", "2026-09-26T08:00:00.000Z");

    const { getBuildInfo } = await import("./build-info");
    expect(getBuildInfo().commitShort).toBe("unknown");
  });
});
