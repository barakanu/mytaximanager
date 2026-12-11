import { describe, expect, it } from "vitest";
import { createOpaqueToken, digestOpaqueToken } from "./tokens";

describe("createOpaqueToken", () => {
  it("is url-safe, so it survives a cookie and a query string unchanged", () => {
    expect(createOpaqueToken()).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("carries thirty-two bytes of randomness", () => {
    expect(Buffer.from(createOpaqueToken(), "base64url")).toHaveLength(32);
  });

  it("never repeats itself", () => {
    const minted = new Set(Array.from({ length: 200 }, createOpaqueToken));
    expect(minted.size).toBe(200);
  });
});

describe("digestOpaqueToken", () => {
  it("does not return the token", () => {
    const token = createOpaqueToken();
    expect(digestOpaqueToken(token)).not.toBe(token);
  });

  it("answers the same digest for the same token, so a lookup is one indexed read", () => {
    const token = createOpaqueToken();
    expect(digestOpaqueToken(token)).toBe(digestOpaqueToken(token));
  });

  // Pinned to a known vector: every session and every device marker in the
  // database was stored through this function, so a change of algorithm or of
  // encoding would sign everyone out at once and read as a breach.
  it("is SHA-256 in base64url", () => {
    expect(digestOpaqueToken("mytaximanager")).toBe("ISIbbt5oPtii4Lx_JjIkOratl6OxDg9Xzo1_xjuJzfw");
  });
});
