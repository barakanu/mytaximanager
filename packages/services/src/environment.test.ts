import { describe, expect, it } from "vitest";
import {
  backupRetentionDays,
  clientAddressFrom,
  legalTextsReviewed,
  refuseUnsafeStart,
} from "./environment";

/** A deployment's environment that every start refusal accepts. */
const DEPLOYED = {
  MTM_REFUSE_FOREIGN_SECRETS: "1",
  MTM_REFUSE_INSECURE_PRODUCTION: "1",
  APP_URL: "https://fleet.example.com",
  STORAGE_PUBLIC_URL: "https://fleet-files.example.com",
  STORAGE_ACCESS_KEY: "prod-access-key-01",
  STORAGE_SECRET_KEY: "prod-secret-key-long",
  MTM_SECURITY_CONTACT: "mailto:security@fleet.example",
  TRUSTED_PROXY_HOPS: "1",
};

describe("refuseUnsafeStart", () => {
  it("lets a well-set deployment start, and a development machine or a test suite", () => {
    expect(() => refuseUnsafeStart(DEPLOYED)).not.toThrow();
    expect(() => refuseUnsafeStart({})).not.toThrow();
    expect(() => refuseUnsafeStart({ MTM_ARGON2_MEMORY_KIB: "1024" })).not.toThrow();
  });

  it("holds every refusal a process owes at start, each naming its variable", () => {
    expect(() =>
      refuseUnsafeStart({ ...DEPLOYED, DATABASE_ADMIN_URL: "postgres://owner" }),
    ).toThrow(/DATABASE_ADMIN_URL/);
    expect(() => refuseUnsafeStart({ ...DEPLOYED, APP_URL: "http://fleet.example.com" })).toThrow(
      /APP_URL/,
    );
    expect(() => refuseUnsafeStart({ ...DEPLOYED, COOKIE_SECURE: "false" })).toThrow(
      /COOKIE_SECURE/,
    );
    expect(() => refuseUnsafeStart({ ...DEPLOYED, MTM_ARGON2_MEMORY_KIB: "1024" })).toThrow(
      /MTM_ARGON2_MEMORY_KIB/,
    );
    expect(() => refuseUnsafeStart({ ...DEPLOYED, MTM_SKIP_BREACHED_PASSWORD_CHECK: "1" })).toThrow(
      /MTM_SKIP_BREACHED_PASSWORD_CHECK/,
    );
    expect(() => refuseUnsafeStart({ TRUSTED_PROXY_HOPS: "one" })).toThrow(/TRUSTED_PROXY_HOPS/);
    expect(() => refuseUnsafeStart({ MTM_ARGON2_MEMORY_KIB: "fast" })).toThrow(
      /MTM_ARGON2_MEMORY_KIB/,
    );
    expect(() => refuseUnsafeStart({ MTM_LEGAL_TEXTS_REVIEWED: "yes" })).toThrow(
      /MTM_LEGAL_TEXTS_REVIEWED/,
    );
    expect(() => refuseUnsafeStart({ BACKUP_RETENTION_DAYS: "two weeks" })).toThrow(
      /BACKUP_RETENTION_DAYS/,
    );
  });

  it("starts whether or not the operator attests to the legal texts", () => {
    expect(() => refuseUnsafeStart({ ...DEPLOYED, MTM_LEGAL_TEXTS_REVIEWED: "1" })).not.toThrow();
    expect(legalTextsReviewed({ ...DEPLOYED, MTM_LEGAL_TEXTS_REVIEWED: "1" })).toBe(true);
    expect(legalTextsReviewed(DEPLOYED)).toBe(false);
  });

  it("reads the backup retention the privacy notice quotes, the default when unset", () => {
    expect(backupRetentionDays(DEPLOYED)).toBe(14);
    expect(backupRetentionDays({ ...DEPLOYED, BACKUP_RETENTION_DAYS: "30" })).toBe(30);
    expect(() => refuseUnsafeStart({ ...DEPLOYED, BACKUP_RETENTION_DAYS: "30" })).not.toThrow();
  });
});

describe("clientAddressFrom", () => {
  it("takes the entry the configured proxies vouch for, counted from the right", () => {
    const header = "198.51.100.7, 203.0.113.9";
    expect(clientAddressFrom(header, { TRUSTED_PROXY_HOPS: "1" })).toBe("203.0.113.9");
    expect(clientAddressFrom(header, { TRUSTED_PROXY_HOPS: "2" })).toBe("198.51.100.7");
    expect(clientAddressFrom(header, { TRUSTED_PROXY_HOPS: "0" })).toBeNull();
  });
});
