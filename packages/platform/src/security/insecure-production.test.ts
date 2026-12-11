import { describe, expect, it } from "vitest";
import { refuseInsecureProduction } from "./insecure-production";

const deployed = {
  MTM_REFUSE_INSECURE_PRODUCTION: "1",
  APP_URL: "https://fleet.example.com",
  STORAGE_PUBLIC_URL: "https://fleet-files.example.com",
  STORAGE_ACCESS_KEY: "prod-access-key-01",
  STORAGE_SECRET_KEY: "prod-secret-key-long",
  MTM_SECURITY_CONTACT: "mailto:security@fleet.example",
};

describe("refuseInsecureProduction", () => {
  it("is silent where the image has not turned it on, as for the end-to-end server", () => {
    expect(() =>
      refuseInsecureProduction({
        NODE_ENV: "production",
        APP_URL: "http://localhost:3010",
        STORAGE_PUBLIC_URL: "http://127.0.0.1:9010",
        STORAGE_ACCESS_KEY: "mtm",
        STORAGE_SECRET_KEY: "mtm-local-only",
      }),
    ).not.toThrow();
  });

  it("refuses local storage defaults and http origins in a deployment", () => {
    expect(() =>
      refuseInsecureProduction({
        ...deployed,
        APP_URL: "http://fleet.example.com",
        STORAGE_ACCESS_KEY: "mtm",
        STORAGE_SECRET_KEY: "mtm-local-only",
      }),
    ).toThrow(/APP_URL|STORAGE_ACCESS_KEY|STORAGE_SECRET_KEY/);
  });

  it("accepts https origins with non-local storage keys and a real contact", () => {
    expect(() => refuseInsecureProduction(deployed)).not.toThrow();
  });

  it("refuses a placeholder security contact in a deployment", () => {
    expect(() =>
      refuseInsecureProduction({
        ...deployed,
        MTM_SECURITY_CONTACT: "mailto:security-reports@example.com",
      }),
    ).toThrow(/MTM_SECURITY_CONTACT/);
    expect(() =>
      refuseInsecureProduction({ ...deployed, MTM_SECURITY_CONTACT: undefined }),
    ).toThrow(/MTM_SECURITY_CONTACT/);
  });

  it("refuses a deployment that forces Secure cookies off", () => {
    expect(() => refuseInsecureProduction({ ...deployed, COOKIE_SECURE: "false" })).toThrow(
      /COOKIE_SECURE/,
    );
  });

  it("refuses a lowered password work factor in a deployment, and only there", () => {
    expect(() => refuseInsecureProduction({ ...deployed, MTM_ARGON2_MEMORY_KIB: "1024" })).toThrow(
      /MTM_ARGON2_MEMORY_KIB/,
    );
    expect(() =>
      refuseInsecureProduction({ ...deployed, MTM_SKIP_BREACHED_PASSWORD_CHECK: "1" }),
    ).toThrow(/MTM_SKIP_BREACHED_PASSWORD_CHECK/);
    expect(() =>
      refuseInsecureProduction({ ...deployed, MTM_SKIP_WEBAUTHN_ENROLLMENT: "1" }),
    ).toThrow(/MTM_SKIP_WEBAUTHN_ENROLLMENT/);
    // The flag, not NODE_ENV, is the sign of a deployment: the end-to-end
    // server runs the production bundle, and the test suites set the cost.
    expect(() =>
      refuseInsecureProduction({ NODE_ENV: "production", MTM_ARGON2_MEMORY_KIB: "1024" }),
    ).not.toThrow();
  });

  it("leaves the override alone where the image has not turned enforcement on", () => {
    expect(() =>
      refuseInsecureProduction({ NODE_ENV: "production", COOKIE_SECURE: "0" }),
    ).not.toThrow();
  });
});
