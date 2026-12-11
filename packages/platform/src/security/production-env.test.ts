import { describe, expect, it } from "vitest";
import {
  assessProductionEnv,
  isReportableContact,
  isVapidSubject,
  looksLikeAgeRecipient,
} from "./production-env";

const AGE = "age1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

function productionEnv(
  overrides: Record<string, string | undefined> = {},
): Record<string, string | undefined> {
  return {
    APP_URL: "https://fleet.example.com",
    APP_DOMAIN: "fleet.example.com",
    FILES_DOMAIN: "fleet-files.example.com",
    EDGE_NETWORK: "edge",
    POSTGRES_PASSWORD: "a".repeat(32),
    POSTGRES_APP_PASSWORD: "b".repeat(32),
    POSTGRES_BACKUP_PASSWORD: "c".repeat(32),
    AGE_PUBLIC_KEY: AGE,
    STORAGE_BUCKET: "mtm",
    STORAGE_ACCESS_KEY: "prod-access-key-01",
    STORAGE_SECRET_KEY: "prod-secret-key-long",
    STORAGE_BACKUP_ACCESS_KEY: "backup-access-key-1",
    STORAGE_BACKUP_SECRET_KEY: "backup-secret-key-1",
    STORAGE_PUBLIC_URL: "https://fleet-files.example.com",
    MTM_SECURITY_CONTACT: "mailto:security@fleet.example",
    MTM_LEGAL_TEXTS_REVIEWED: "1",
    WORKER_HEALTHCHECK_URL: "https://hc.example/ping",
    VAPID_PUBLIC_KEY: "vapid-public",
    VAPID_PRIVATE_KEY: "vapid-private",
    VAPID_SUBJECT: "mailto:ops@fleet.example",
    SMTP_HOST: "smtp.example.com",
    ...overrides,
  };
}

describe("looksLikeAgeRecipient", () => {
  it("accepts one or more age1 recipients", () => {
    expect(looksLikeAgeRecipient(AGE)).toBe(true);
    expect(looksLikeAgeRecipient(`${AGE} ${AGE}`)).toBe(true);
  });

  it("refuses anything else", () => {
    expect(looksLikeAgeRecipient("ssh-ed25519 AAAA")).toBe(false);
    expect(looksLikeAgeRecipient("age1short")).toBe(false);
    expect(looksLikeAgeRecipient("")).toBe(false);
  });
});

describe("assessProductionEnv", () => {
  it("passes a complete production file", () => {
    const result = assessProductionEnv(productionEnv(), {
      backup: { BACKUP_REMOTE: "offsite:mtm", BACKUP_HEALTHCHECK_URL: "https://hc.example/b" },
    });
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it("refuses local defaults and short passwords", () => {
    const result = assessProductionEnv(
      productionEnv({
        POSTGRES_PASSWORD: "mtm",
        STORAGE_SECRET_KEY: "mtm-local-only",
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.errors.map((finding) => finding.name)).toEqual(
      expect.arrayContaining(["POSTGRES_PASSWORD", "STORAGE_SECRET_KEY"]),
    );
  });

  it("refuses matching role passwords", () => {
    const same = "d".repeat(32);
    const result = assessProductionEnv(
      productionEnv({
        POSTGRES_PASSWORD: same,
        POSTGRES_APP_PASSWORD: same,
      }),
    );
    expect(result.errors.some((finding) => finding.name === "POSTGRES_APP_PASSWORD")).toBe(true);
  });

  it("refuses http origins unless a localhost dry-run is allowed", () => {
    const publicHttp = assessProductionEnv(
      productionEnv({
        APP_URL: "http://fleet.example.com",
        STORAGE_PUBLIC_URL: "http://fleet-files.example.com",
      }),
    );
    expect(publicHttp.ok).toBe(false);

    const local = assessProductionEnv(
      productionEnv({
        APP_URL: "http://localhost:3010",
        STORAGE_PUBLIC_URL: "http://127.0.0.1:9010",
        APP_DOMAIN: "localhost",
        FILES_DOMAIN: "files.localhost",
      }),
      { allowLocalHttp: true },
    );
    expect(local.ok).toBe(true);
    expect(local.warnings.some((finding) => finding.name === "APP_URL")).toBe(true);
  });

  it("refuses the same host for the app and the files", () => {
    const result = assessProductionEnv(
      productionEnv({
        APP_DOMAIN: "fleet.example.com",
        FILES_DOMAIN: "fleet.example.com",
      }),
    );
    expect(result.errors.some((finding) => finding.name === "FILES_DOMAIN")).toBe(true);
  });

  it("refuses a stack with no edge to join: nothing else is published", () => {
    for (const missing of [undefined, "", "  "]) {
      const result = assessProductionEnv(productionEnv({ EDGE_NETWORK: missing }));
      expect(result.ok).toBe(false);
      expect(result.errors.map((finding) => finding.name)).toEqual(["EDGE_NETWORK"]);
    }
  });

  it("leaves the certificate's address to the edge, and its entrypoint and resolver to their defaults", () => {
    const result = assessProductionEnv(
      productionEnv({ EDGE_ENTRYPOINT: undefined, EDGE_CERT_RESOLVER: "" }),
      { backup: { BACKUP_REMOTE: "offsite:mtm", BACKUP_HEALTHCHECK_URL: "https://hc.example/b" } },
    );
    expect(result.errors).toEqual([]);
    expect(result.warnings.map((finding) => finding.name)).not.toContain("ACME_EMAIL");
    expect(result.warnings).toEqual([]);
  });

  it("warns when monitoring and backup.env are missing", () => {
    const result = assessProductionEnv(
      productionEnv({
        WORKER_HEALTHCHECK_URL: undefined,
        SMTP_HOST: "",
        VAPID_PUBLIC_KEY: undefined,
        VAPID_PRIVATE_KEY: undefined,
        VAPID_SUBJECT: undefined,
      }),
    );
    expect(result.ok).toBe(true);
    expect(result.warnings.map((finding) => finding.name)).toEqual(
      expect.arrayContaining([
        "WORKER_HEALTHCHECK_URL",
        "SMTP_HOST",
        "VAPID_PUBLIC_KEY",
        "backup.env",
      ]),
    );
  });

  it("refuses a placeholder security contact and a backup key that is the app's", () => {
    const placeholder = assessProductionEnv(
      productionEnv({ MTM_SECURITY_CONTACT: "mailto:security-reports@example.com" }),
    );
    expect(placeholder.ok).toBe(false);
    expect(placeholder.errors.some((finding) => finding.name === "MTM_SECURITY_CONTACT")).toBe(
      true,
    );

    const shared = assessProductionEnv(
      productionEnv({
        STORAGE_BACKUP_ACCESS_KEY: "prod-access-key-01",
        STORAGE_BACKUP_SECRET_KEY: "backup-secret-key-1",
      }),
    );
    expect(shared.errors.some((finding) => finding.name === "STORAGE_BACKUP_ACCESS_KEY")).toBe(
      true,
    );

    const half = assessProductionEnv(
      productionEnv({
        STORAGE_BACKUP_ACCESS_KEY: "backup-access-key-1",
        STORAGE_BACKUP_SECRET_KEY: undefined,
      }),
    );
    expect(half.errors.some((finding) => finding.name === "STORAGE_BACKUP_SECRET_KEY")).toBe(true);
  });

  it("warns when the nightly backup still uses the app's root key", () => {
    const result = assessProductionEnv(
      productionEnv({
        STORAGE_BACKUP_ACCESS_KEY: undefined,
        STORAGE_BACKUP_SECRET_KEY: undefined,
      }),
      { backup: { BACKUP_REMOTE: "offsite:mtm", BACKUP_HEALTHCHECK_URL: "https://hc.example/b" } },
    );
    expect(result.ok).toBe(true);
    expect(result.warnings.map((finding) => finding.name)).toEqual(["STORAGE_BACKUP_ACCESS_KEY"]);
  });

  it("accepts a mailto or https contact and refuses a documentation host", () => {
    expect(isReportableContact("mailto:security@fleet.example")).toBe(true);
    expect(isReportableContact("https://fleet.example/security")).toBe(true);
    expect(isReportableContact("mailto:security@example.com")).toBe(false);
    expect(isReportableContact("http://fleet.example/security")).toBe(false);
  });

  it("warns while the legal texts are the unreviewed template, and refuses a value that says neither", () => {
    const unset = assessProductionEnv(productionEnv({ MTM_LEGAL_TEXTS_REVIEWED: undefined }), {
      backup: { BACKUP_REMOTE: "offsite:mtm", BACKUP_HEALTHCHECK_URL: "https://hc.example/b" },
    });
    expect(unset.ok).toBe(true);
    expect(unset.warnings.map((finding) => finding.name)).toEqual(["MTM_LEGAL_TEXTS_REVIEWED"]);

    for (const value of ["yes", "true", "0"]) {
      const malformed = assessProductionEnv(productionEnv({ MTM_LEGAL_TEXTS_REVIEWED: value }));
      expect(malformed.ok).toBe(false);
      expect(malformed.errors.map((finding) => finding.name)).toContain("MTM_LEGAL_TEXTS_REVIEWED");
    }
  });

  it("refuses a backup retention the backup service would refuse", () => {
    expect(assessProductionEnv(productionEnv({ BACKUP_RETENTION_DAYS: "30" })).errors).toEqual([]);
    for (const value of ["0", "two weeks", "1.5"]) {
      const result = assessProductionEnv(productionEnv({ BACKUP_RETENTION_DAYS: value }));
      expect(result.errors.map((finding) => finding.name)).toEqual(["BACKUP_RETENTION_DAYS"]);
    }
  });

  it("refuses a half-configured VAPID pair", () => {
    const result = assessProductionEnv(
      productionEnv({ VAPID_PUBLIC_KEY: "only-public", VAPID_PRIVATE_KEY: undefined }),
    );
    expect(result.errors.some((finding) => finding.name === "VAPID_PRIVATE_KEY")).toBe(true);
  });

  it("refuses a VAPID subject a push service will not accept, once keys are set", () => {
    expect(isVapidSubject("mailto:ops@fleet.example")).toBe(true);
    expect(isVapidSubject("https://fleet.example/contact")).toBe(true);
    expect(isVapidSubject("mailto:contact@example.com")).toBe(false);
    expect(isVapidSubject("https://localhost/contact")).toBe(false);
    expect(isVapidSubject("http://fleet.example/contact")).toBe(false);

    for (const subject of [
      undefined,
      "",
      "mailto:contact@example.com",
      "https://localhost/contact",
    ]) {
      const result = assessProductionEnv(productionEnv({ VAPID_SUBJECT: subject }));
      expect(result.ok).toBe(false);
      expect(result.errors.some((finding) => finding.name === "VAPID_SUBJECT")).toBe(true);
    }
  });
});
