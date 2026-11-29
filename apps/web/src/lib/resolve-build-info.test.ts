import { describe, expect, it } from "vitest";
import { resolveBuildInfo } from "./resolve-build-info";

describe("resolveBuildInfo", () => {
  it("prefers an explicit override over CI and package defaults", () => {
    const info = resolveBuildInfo({
      MTM_BUILD_VERSION: "9.9.9",
      MTM_BUILD_LICENSE: "Apache-2.0",
      MTM_GIT_SHA: "deadbeefcafebabe",
      MTM_BUILD_TIME: "2026-01-02T03:04:05.000Z",
      GITHUB_SHA: "should-not-win",
    });

    expect(info).toEqual({
      version: "9.9.9",
      license: "Apache-2.0",
      commit: "deadbeefcafebabe",
      builtAt: "2026-01-02T03:04:05.000Z",
      sourceUrl: "https://github.com/barakanu/mytaximanager",
    });
  });

  it("falls back to GITHUB_SHA when no explicit commit is set", () => {
    const info = resolveBuildInfo({
      MTM_BUILD_VERSION: "0.3.0",
      MTM_BUILD_LICENSE: "MIT",
      GITHUB_SHA: "abcdef0123456789",
      MTM_BUILD_TIME: "2026-01-02T03:04:05.000Z",
    });

    expect(info.commit).toBe("abcdef0123456789");
  });

  it("keeps a build time only when it is an instant", () => {
    const typed = resolveBuildInfo({ MTM_GIT_SHA: "abc", MTM_BUILD_TIME: "yesterday, roughly" });
    expect(typed.builtAt).not.toBe("yesterday, roughly");
    expect(Number.isNaN(Date.parse(typed.builtAt))).toBe(false);

    const dated = resolveBuildInfo({ MTM_GIT_SHA: "abc", MTM_BUILD_TIME: "2026-01-02T03:04:05Z" });
    expect(dated.builtAt).toBe("2026-01-02T03:04:05.000Z");
  });

  it("reads version and license from package.json when unset", () => {
    const info = resolveBuildInfo({
      MTM_GIT_SHA: "abc",
      MTM_BUILD_TIME: "2026-01-02T03:04:05.000Z",
    });

    expect(info.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(info.license).toBe("AGPL-3.0-only");
  });
});

describe("the source a build links to", () => {
  const commit = "c0ffee00".repeat(5);
  const at = { MTM_GIT_SHA: commit, MTM_BUILD_TIME: "2026-01-02T03:04:05.000Z" };

  it("opens the manifest's repository at the commit it was built from", () => {
    expect(resolveBuildInfo(at).sourceUrl).toBe(
      `https://github.com/barakanu/mytaximanager/tree/${commit}`,
    );
  });

  it("names the repository a GitHub Actions build runs in, so a fork points at itself", () => {
    const info = resolveBuildInfo({
      ...at,
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_REPOSITORY: "someone-else/their-fork",
    });
    expect(info.sourceUrl).toBe(`https://github.com/someone-else/their-fork/tree/${commit}`);
  });

  it("takes MTM_SOURCE_URL as given, ahead of everything else", () => {
    const info = resolveBuildInfo({
      ...at,
      MTM_SOURCE_URL: "https://code.example.com/fleet/books/-/tree/v2",
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_REPOSITORY: "someone-else/their-fork",
    });
    expect(info.sourceUrl).toBe("https://code.example.com/fleet/books/-/tree/v2");
  });

  it("opens the repository itself when the commit is not a full hash", () => {
    expect(resolveBuildInfo({ ...at, MTM_GIT_SHA: "unknown" }).sourceUrl).toBe(
      "https://github.com/barakanu/mytaximanager",
    );
  });

  it("links nothing rather than a URL that is not https", () => {
    for (const value of ["javascript:alert(1)", "http://code.example.com/books", "not a url"]) {
      expect(resolveBuildInfo({ ...at, MTM_SOURCE_URL: value }).sourceUrl).toBeNull();
    }
    const plain = resolveBuildInfo({
      ...at,
      GITHUB_SERVER_URL: "http://git.example.com",
      GITHUB_REPOSITORY: "fleet/books",
    });
    expect(plain.sourceUrl).toBeNull();
  });
});
