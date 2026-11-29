import { describe, expect, it } from "vitest";
import { ForeignSecretsPresent, foreignSecretsIn, refuseForeignSecrets } from "./foreign-secrets";

describe("foreign secrets", () => {
  it("names the other services' credentials that are set, and ignores blanks", () => {
    expect(
      foreignSecretsIn({
        POSTGRES_PASSWORD: "owner-secret",
        POSTGRES_APP_PASSWORD: "",
        DATABASE_ADMIN_URL: "",
        RCLONE_CONFIG_OFFSITE_PASS: "remote-secret",
        DATABASE_URL: "postgresql://app@db/x",
        STORAGE_SECRET_KEY: "the app needs this one",
      }),
    ).toEqual(["POSTGRES_PASSWORD", "RCLONE_CONFIG_OFFSITE_PASS"]);
  });

  it("refuses to start with one present, naming it and never its value", () => {
    let caught: unknown;
    try {
      refuseForeignSecrets({
        MTM_REFUSE_FOREIGN_SECRETS: "1",
        POSTGRES_PASSWORD: "owner-secret",
        DATABASE_ADMIN_URL: "postgresql://mtm:owner-secret@db/x",
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ForeignSecretsPresent);
    expect((caught as ForeignSecretsPresent).names).toEqual([
      "DATABASE_ADMIN_URL",
      "POSTGRES_PASSWORD",
    ]);
    expect((caught as Error).message).not.toContain("owner-secret");
  });

  it("starts when every foreign credential is blank", () => {
    expect(() =>
      refuseForeignSecrets({
        MTM_REFUSE_FOREIGN_SECRETS: "1",
        POSTGRES_PASSWORD: "",
        DATABASE_ADMIN_URL: "",
      }),
    ).not.toThrow();
  });

  it("does not enforce outside the images, where a developer's .env holds the owner", () => {
    expect(() =>
      refuseForeignSecrets({ DATABASE_ADMIN_URL: "postgresql://mtm:mtm@localhost/x" }),
    ).not.toThrow();
  });
});
