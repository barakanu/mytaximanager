import { describe, expect, it, vi } from "vitest";
import nextConfig from "../next.config";

/**
 * Response headers the application must keep emitting, read from the
 * configuration Next serves. A silent removal would leave every page framable,
 * sniffable or without HSTS on a Secure deployment — none of which fail a
 * functional test.
 */

async function headerRules() {
  const rules = await nextConfig.headers!();
  expect(rules).toHaveLength(1);
  return rules[0]!;
}

async function headers(): Promise<Record<string, string>> {
  const rule = await headerRules();
  return Object.fromEntries(rule.headers.map(({ key, value }) => [key, value]));
}

describe("next.config response headers", () => {
  it.each([
    ["X-Content-Type-Options", "nosniff"],
    ["Referrer-Policy", "strict-origin-when-cross-origin"],
    ["X-Frame-Options", "DENY"],
    ["Cross-Origin-Opener-Policy", "same-origin"],
    ["X-DNS-Prefetch-Control", "off"],
    ["Permissions-Policy", "camera=(), microphone=(), geolocation=()"],
  ] as const)("sets %s to %s", async (key, value) => {
    expect((await headers())[key]).toBe(value);
  });

  it("emits HSTS exactly when cookies are Secure, with a two-year preloadable max-age", async () => {
    vi.stubEnv("COOKIE_SECURE", "true");
    expect((await headers())["Strict-Transport-Security"]).toBe(
      "max-age=63072000; includeSubDomains; preload",
    );
    vi.stubEnv("COOKIE_SECURE", "false");
    expect(await headers()).not.toHaveProperty("Strict-Transport-Security");
  });

  it("does not apply headers to the framework's own routes, the HMR socket among them", async () => {
    expect((await headerRules()).source).toBe("/((?!_next/).*)");
  });
});
