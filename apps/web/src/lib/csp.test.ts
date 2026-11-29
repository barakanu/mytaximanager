import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@mtm/services/environment", () => ({ storagePublicOrigin: vi.fn() }));

const services = await import("@mtm/services/environment");
const { contentSecurityPolicy, createNonce, currentContentSecurityPolicy, extraOrigins } =
  await import("./csp");

/**
 * The policy the browser is given.
 *
 * A directive quietly lost here does not break anything visibly: it either
 * stops the phone uploading a photograph, or it stops protecting the page. Both
 * are the kind of regression nobody notices until it matters.
 */

const PRODUCTION = {
  appUrl: "https://books.example.com",
  storagePublicUrl: "https://files.example.com",
  filesDomain: "files.example.com",
  isDevelopment: false,
};

function directives(policy: string): Map<string, string> {
  return new Map(
    policy.split("; ").map((directive) => {
      const [name, ...values] = directive.split(" ");
      return [name ?? "", values.join(" ")];
    }),
  );
}

describe("extraOrigins", () => {
  it("allows the object store the phone uploads to", () => {
    expect(extraOrigins(PRODUCTION)).toContain("https://files.example.com");
  });

  it("takes the origin, never the path", () => {
    expect(
      extraOrigins({ ...PRODUCTION, storagePublicUrl: "https://files.example.com/bucket/deep" }),
    ).toContain("https://files.example.com");
  });

  it("ignores a value that is not a URL", () => {
    expect(extraOrigins({ ...PRODUCTION, storagePublicUrl: "not a url" })).not.toContain(
      "not a url",
    );
  });

  it("does not invent an origin from a domain that already carries a scheme", () => {
    const origins = extraOrigins({ ...PRODUCTION, filesDomain: "https://files.example.com" });
    expect(origins).not.toContain("https://https://files.example.com");
  });

  it("holds nothing when nothing is configured", () => {
    expect(extraOrigins({ isDevelopment: false })).toEqual([]);
  });
});

describe("contentSecurityPolicy", () => {
  it("refuses framing, plugins and a rewritten base", () => {
    const found = directives(contentSecurityPolicy(PRODUCTION));
    expect(found.get("frame-ancestors")).toBe("'none'");
    expect(found.get("object-src")).toBe("'none'");
    expect(found.get("base-uri")).toBe("'self'");
    expect(found.get("form-action")).toBe("'self'");
  });

  it("runs scripts by nonce only, never inline", () => {
    const script = directives(contentSecurityPolicy(PRODUCTION, "abc123==")).get("script-src");
    expect(script).toContain("'nonce-abc123=='");
    expect(script).toContain("'strict-dynamic'");
    expect(script).not.toContain("'unsafe-inline'");
    expect(script).not.toContain("wasm");
  });

  it("allows no inline script at all without a nonce", () => {
    const script = directives(contentSecurityPolicy(PRODUCTION)).get("script-src");
    expect(script).toBe("'self'");
  });

  it("refuses eval in a build", () => {
    // Turbopack needs it while developing; shipping it would hand any injected
    // string a way to become code.
    expect(directives(contentSecurityPolicy(PRODUCTION)).get("script-src")).not.toContain(
      "'unsafe-eval'",
    );
  });

  it("refuses an injected style block in a build, and keeps React's style attributes", () => {
    const found = directives(contentSecurityPolicy(PRODUCTION));
    expect(found.get("style-src-elem")).toBe("'self'");
    // Left absent on purpose: it falls back to `style-src`, which is what the
    // bar widths and progress fills are written as.
    expect(found.has("style-src-attr")).toBe(false);
    expect(found.get("style-src")).toContain("'unsafe-inline'");
  });

  it("leaves the dev overlay its own style elements while developing", () => {
    const found = directives(contentSecurityPolicy({ ...PRODUCTION, isDevelopment: true }));
    expect(found.has("style-src-elem")).toBe(false);
  });

  it("allows eval while developing, or the page never hydrates", () => {
    expect(
      directives(contentSecurityPolicy({ ...PRODUCTION, isDevelopment: true })).get("script-src"),
    ).toContain("'unsafe-eval'");
  });

  it("lets the page reach and display the object store", () => {
    const found = directives(contentSecurityPolicy(PRODUCTION));
    expect(found.get("connect-src")).toContain("https://files.example.com");
    expect(found.get("img-src")).toContain("https://files.example.com");
    // A photograph is held as a blob on the device before it goes anywhere.
    expect(found.get("img-src")).toContain("blob:");
  });

  it("upgrades insecure requests only where the app is served over TLS", () => {
    expect(contentSecurityPolicy(PRODUCTION)).toContain("upgrade-insecure-requests");
    expect(contentSecurityPolicy({ ...PRODUCTION, appUrl: "http://localhost:3000" })).not.toContain(
      "upgrade-insecure-requests",
    );
  });

  it("allows the service worker its own script", () => {
    expect(directives(contentSecurityPolicy(PRODUCTION)).get("worker-src")).toBe("'self'");
  });
});

describe("createNonce", () => {
  it("is a fresh 128-bit base64 value each time", () => {
    const nonces = new Set(Array.from({ length: 50 }, () => createNonce()));
    expect(nonces.size).toBe(50);
    for (const nonce of nonces) {
      expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    }
  });
});

describe("currentContentSecurityPolicy", () => {
  afterEach(() => {
    vi.mocked(services.storagePublicOrigin).mockReset();
  });

  it("lets the page reach the origin storage signs its links for", () => {
    // Which origin that is — the public URL, or the endpoint when there is
    // none — is storage's to say (`storagePublicOrigin`, tested there); the
    // policy only has to use its answer rather than a copy of the rule.
    vi.mocked(services.storagePublicOrigin).mockReturnValue("http://127.0.0.1:9010");

    expect(directives(currentContentSecurityPolicy()).get("connect-src")).toContain(
      "http://127.0.0.1:9010",
    );
  });

  it("allows no store at all when none is configured", () => {
    vi.mocked(services.storagePublicOrigin).mockReturnValue(null);
    vi.stubEnv("APP_URL", "https://books.example.com");
    vi.stubEnv("FILES_DOMAIN", "");

    expect(directives(currentContentSecurityPolicy()).get("connect-src")).toBe(
      "'self' https://books.example.com",
    );
  });
});
