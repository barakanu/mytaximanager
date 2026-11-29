import { describe, expect, it, vi } from "vitest";
import { settingsFromEnvironment, storagePublicOrigin } from "./settings";

describe("settingsFromEnvironment", () => {
  // Only the environment changes here, and the shared configuration restores
  // it: reading the settings builds no client, and reaching for
  // `resetStorageClient` would pull the AWS SDK into the one test file in this
  // package that has no reason to load it.
  it("is unset until every required value is present", () => {
    vi.stubEnv("STORAGE_ENDPOINT", "");
    vi.stubEnv("STORAGE_BUCKET", "mtm");
    vi.stubEnv("STORAGE_ACCESS_KEY", "mtm");
    vi.stubEnv("STORAGE_SECRET_KEY", "secret");
    expect(settingsFromEnvironment()).toBeNull();
  });

  it("signs against STORAGE_PUBLIC_URL when the server uses an internal host", () => {
    vi.stubEnv("STORAGE_ENDPOINT", "http://storage:9000");
    vi.stubEnv("STORAGE_PUBLIC_URL", "http://127.0.0.1:9010/");
    vi.stubEnv("STORAGE_BUCKET", "mtm");
    vi.stubEnv("STORAGE_ACCESS_KEY", "mtm");
    vi.stubEnv("STORAGE_SECRET_KEY", "mtm-local-only");

    const settings = settingsFromEnvironment();
    expect(settings?.endpoint).toBe("http://storage:9000");
    expect(settings?.publicEndpoint).toBe("http://127.0.0.1:9010");
    expect(settings?.forcePathStyle).toBe(true);
  });

  describe("storagePublicOrigin", () => {
    function configure(endpoint: string, publicUrl: string) {
      vi.stubEnv("STORAGE_ENDPOINT", endpoint);
      vi.stubEnv("STORAGE_PUBLIC_URL", publicUrl);
      vi.stubEnv("STORAGE_BUCKET", "mtm");
      vi.stubEnv("STORAGE_ACCESS_KEY", "mtm");
      vi.stubEnv("STORAGE_SECRET_KEY", "mtm-local-only");
    }

    it("is the public URL's origin when the server reaches the store by another name", () => {
      configure("http://storage:9000", "https://files.example.com/");
      expect(storagePublicOrigin()).toBe("https://files.example.com");
    });

    it("is the endpoint's when there is no public URL: links are signed for it", () => {
      configure("http://127.0.0.1:9010", "");
      expect(storagePublicOrigin()).toBe("http://127.0.0.1:9010");
    });

    it("is nothing without a store, or with an endpoint that is not a URL", () => {
      configure("", "https://files.example.com");
      expect(storagePublicOrigin()).toBeNull();
      configure("storage:9000", "");
      expect(storagePublicOrigin()).toBeNull();
      configure("http://", "");
      expect(storagePublicOrigin()).toBeNull();
    });
  });
});
