import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  configuredBucket,
  copyObject,
  createDownloadUrl,
  createUploadTicket,
  deleteObject,
  inspectObject,
  isPreconditionFailed,
  isS3NotFound,
  putObject,
  readObject,
  readObjectStart,
  resetStorageClient,
  storageIsReachable,
} from "./objects";
import { toBusinessDay } from "@mtm/domain/business-day";
import { isMintedObjectKey } from "./object-key";
import { StorageNotConfiguredError } from "./settings";
import { FakeObjectStore } from "./testing/fake-object-store";

/**
 * The calls that reach a store, against one: the in-process S3 fake the
 * services suite uses too, over real HTTP, so the SDK's signing and its reading
 * of each answer are the code that ships.
 */

const store = new FakeObjectStore();
const KEY = "2026-09/2026-09-09/0b6f3c1e-8a2d-4d6e-9f10-1234567890ab.jpg";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

beforeAll(async () => {
  await store.start();
});

afterAll(async () => {
  await store.stop();
});

beforeEach(() => {
  store.reset();
});

afterEach(() => {
  resetStorageClient();
});

function requestsOf(method: string) {
  return store.requests.filter((request) => request.method === method);
}

describe("an upload ticket", () => {
  it("is a quarter of an hour, for a minted key, signed for its size and its type", async () => {
    const ticket = await createUploadTicket({
      contentType: "image/jpeg",
      sizeBytes: JPEG.length,
      day: toBusinessDay("2026-09-09"),
      fleetId: "00000000-0000-7000-8000-000000000001",
    });

    expect(isMintedObjectKey(ticket.key)).toBe(true);
    expect(ticket.expiresInSeconds).toBe(15 * 60);
    const url = new URL(ticket.url);
    expect(url.origin).toBe(store.endpoint);
    expect(url.pathname).toBe(`/${store.bucket}/${ticket.key}`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
    // The presigner leaves `content-type` out unless told: a JPEG's ticket
    // would then take an HTML page of the same length.
    expect(url.searchParams.get("X-Amz-SignedHeaders")?.split(";")).toEqual(
      expect.arrayContaining(["content-length", "content-type", "host"]),
    );

    expect(await store.upload(ticket.url, "image/jpeg", JPEG)).toBe(200);
    expect(store.objects.get(ticket.key)).toMatchObject({
      contentType: "image/jpeg",
      sizeBytes: JPEG.length,
    });
    // Signing is local: nothing but the upload itself reached the store.
    expect(store.requests.map((request) => request.method)).toEqual(["PUT"]);
  });

  it("is signed for the host the phone reaches when the server reaches the store by another", async () => {
    vi.stubEnv("STORAGE_PUBLIC_URL", "https://files.example.com/");
    resetStorageClient();

    const ticket = await createUploadTicket({
      contentType: "image/png",
      sizeBytes: 8,
      day: toBusinessDay("2026-09-09"),
      fleetId: "00000000-0000-7000-8000-000000000001",
    });
    expect(new URL(ticket.url).origin).toBe("https://files.example.com");
  });
});

describe("a download link", () => {
  it("serves a photograph as its recorded type, shown and never cached", async () => {
    store.place(KEY, { contentType: "image/jpeg", sizeBytes: JPEG.length, bytes: JPEG });
    const url = new URL(await createDownloadUrl(KEY, "image/jpeg"));

    expect(url.pathname).toBe(`/${store.bucket}/${KEY}`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(url.searchParams.get("response-content-type")).toBe("image/jpeg");
    expect(url.searchParams.get("response-content-disposition")).toBe(
      'inline; filename="0b6f3c1e-8a2d-4d6e-9f10-1234567890ab.jpg"',
    );
    expect(url.searchParams.get("response-cache-control")).toBe("private, no-store");
    expect(new Uint8Array(await (await fetch(url)).arrayBuffer())).toEqual(JPEG);
  });

  it("hands a document over as a download, never as something to render", async () => {
    const url = new URL(await createDownloadUrl(KEY.replace(".jpg", ".pdf"), "application/pdf"));
    expect(url.searchParams.get("response-content-disposition")).toMatch(/^attachment;/);
  });

  it("is refused for a key the application did not mint, before anything is signed", async () => {
    // The file name in the header is the key's last segment: a key of any
    // other shape would let the caller write that header.
    for (const key of [
      'photos/"; filename="invoice.html',
      "2026-09/2026-09-09/../../other-bucket/secret.jpg",
      KEY.replace(".jpg", ".html"),
    ]) {
      await expect(createDownloadUrl(key, "image/jpeg")).rejects.toThrow(RangeError);
    }
    expect(store.requests).toEqual([]);
  });
});

describe("inspecting what arrived", () => {
  it("reads its size, its type and the version it is", async () => {
    store.place(KEY, { contentType: "image/jpeg", sizeBytes: 4096 });
    expect(await inspectObject(KEY)).toEqual({
      sizeBytes: 4096,
      contentType: "image/jpeg",
      etag: store.objects.get(KEY)?.etag,
    });
  });

  it("answers nothing for an object that never arrived", async () => {
    expect(await inspectObject(KEY)).toBeNull();
  });

  it("throws when the store refuses, rather than calling the object missing", async () => {
    store.place(KEY, { contentType: "image/jpeg", sizeBytes: 4096 });
    store.refusing.add(KEY);
    await expect(inspectObject(KEY)).rejects.toSatisfy((error) => !isS3NotFound(error));
  });
});

describe("copying an upload out of the uploader's reach", () => {
  const TARGET = KEY.replace("0b6f3c1e", "1c7a4d2f");

  it("copies the version that was inspected, as the given type", async () => {
    store.place(KEY, { contentType: "image/jpeg", sizeBytes: JPEG.length, bytes: JPEG });
    const inspected = await inspectObject(KEY);

    await copyObject(KEY, TARGET, { contentType: "image/jpeg", ifMatch: inspected?.etag });

    expect(store.objects.get(TARGET)).toMatchObject({ contentType: "image/jpeg", bytes: JPEG });
    expect(requestsOf("PUT")[0]?.headers["x-amz-copy-source-if-match"]).toBe(inspected?.etag);
  });

  it("refuses a version swapped in since it was inspected, and copies nothing", async () => {
    store.place(KEY, { contentType: "image/jpeg", sizeBytes: JPEG.length, bytes: JPEG });
    const inspected = await inspectObject(KEY);
    store.place(KEY, { contentType: "image/jpeg", sizeBytes: 12, bytes: new Uint8Array(12) });

    const copied = copyObject(KEY, TARGET, { contentType: "image/jpeg", ifMatch: inspected?.etag });

    await expect(copied).rejects.toSatisfy(isPreconditionFailed);
    expect(store.objects.has(TARGET)).toBe(false);
  });

  it("copies whatever is there when no version is named", async () => {
    store.place(KEY, { contentType: "application/octet-stream", sizeBytes: 4 });
    await copyObject(KEY, TARGET, { contentType: "image/jpeg" });

    expect(store.objects.get(TARGET)?.contentType).toBe("image/jpeg");
    expect(requestsOf("PUT")[0]?.headers).not.toHaveProperty("x-amz-copy-source-if-match");
  });
});

describe("reading an upload whole, to write the copy the application makes", () => {
  const TARGET = KEY.replace("0b6f3c1e", "1c7a4d2f");

  it("reads the version that was inspected, and writes the copy as the given type", async () => {
    store.place(KEY, { contentType: "image/jpeg", sizeBytes: JPEG.length, bytes: JPEG });
    const inspected = await inspectObject(KEY);

    const bytes = await readObject(KEY, { ifMatch: inspected?.etag });
    expect(bytes).toEqual(JPEG);
    expect(requestsOf("GET")[0]?.headers["if-match"]).toBe(inspected?.etag);

    await putObject(TARGET, bytes.subarray(0, 4), "image/jpeg");
    expect(store.objects.get(TARGET)).toMatchObject({
      contentType: "image/jpeg",
      sizeBytes: 4,
      bytes: JPEG.subarray(0, 4),
    });
  });

  it("refuses a version swapped in since it was inspected", async () => {
    store.place(KEY, { contentType: "image/jpeg", sizeBytes: JPEG.length, bytes: JPEG });
    const inspected = await inspectObject(KEY);
    store.place(KEY, { contentType: "image/jpeg", sizeBytes: 12, bytes: new Uint8Array(12) });

    await expect(readObject(KEY, { ifMatch: inspected?.etag })).rejects.toSatisfy(
      isPreconditionFailed,
    );
  });

  it("reads whatever is there when no version is named", async () => {
    store.place(KEY, { contentType: "image/jpeg", sizeBytes: 3 });
    expect(await readObject(KEY)).toEqual(new Uint8Array(3));
    expect(requestsOf("GET")[0]?.headers).not.toHaveProperty("if-match");
  });
});

describe("reading the first bytes", () => {
  it("asks for that range only, and returns no more", async () => {
    store.place(KEY, { contentType: "image/jpeg", sizeBytes: JPEG.length, bytes: JPEG });

    expect(await readObjectStart(KEY, 4)).toEqual(JPEG.subarray(0, 4));
    expect(requestsOf("GET")[0]?.headers.range).toBe("bytes=0-3");
  });
});

describe("deleting an object", () => {
  it("removes it with one request", async () => {
    store.place(KEY, { contentType: "image/jpeg", sizeBytes: 4 });
    await deleteObject(KEY);

    expect(store.objects.has(KEY)).toBe(false);
    expect(requestsOf("DELETE")).toHaveLength(1);
  });

  it("throws when the store refuses, after one request: the outbox owns the retries", async () => {
    store.place(KEY, { contentType: "image/jpeg", sizeBytes: 4 });
    store.refusing.add(KEY);

    await expect(deleteObject(KEY)).rejects.toMatchObject({ $metadata: { httpStatusCode: 403 } });
    expect(requestsOf("DELETE")).toHaveLength(1);
    expect(store.objects.has(KEY)).toBe(true);
  });

  it("deletes from the bucket the attachment was recorded in, and does not call a 404 gone", async () => {
    await expect(deleteObject(KEY, { bucket: "a-bucket-that-moved" })).rejects.toSatisfy(
      isS3NotFound,
    );
    expect(requestsOf("DELETE")[0]?.path).toBe(`/a-bucket-that-moved/${KEY}`);
  });
});

describe("whether the store is there", () => {
  it("is reachable when it answers for the bucket", async () => {
    expect(await storageIsReachable()).toBe(true);
    expect(configuredBucket()).toBe(store.bucket);
  });

  it("is not, when the bucket has not been created", async () => {
    // Creating it is the operator's: the application no longer makes one on
    // the first upload, so a missing bucket has to show here.
    store.bucketMissing = true;
    expect(await storageIsReachable()).toBe(false);
  });

  it("has nothing to reach when storage is not configured, and every call says why", async () => {
    vi.stubEnv("STORAGE_ENDPOINT", "");
    resetStorageClient();

    expect(await storageIsReachable()).toBe(true);
    expect(() => configuredBucket()).toThrow(StorageNotConfiguredError);
  });
});

describe("reading the store's answers", () => {
  it("recognises the store refusing a copy of a version that changed", () => {
    expect(isPreconditionFailed({ name: "PreconditionFailed" })).toBe(true);
    expect(isPreconditionFailed({ $metadata: { httpStatusCode: 412 } })).toBe(true);
    expect(isPreconditionFailed({ name: "NoSuchKey", $metadata: { httpStatusCode: 404 } })).toBe(
      false,
    );
  });

  it("recognises a 404 from the AWS SDK metadata", () => {
    expect(isS3NotFound({ name: "NotFound", $metadata: { httpStatusCode: 404 } })).toBe(true);
    expect(isS3NotFound({ name: "NoSuchBucket" })).toBe(true);
  });

  it("does not treat auth or network failures as a missing object", () => {
    expect(
      isS3NotFound({ name: "CredentialsProviderError", $metadata: { httpStatusCode: 403 } }),
    ).toBe(false);
    expect(isS3NotFound({ name: "TimeoutError" })).toBe(false);
    expect(isS3NotFound(new Error("connect ECONNREFUSED"))).toBe(false);
    expect(isS3NotFound("not an object")).toBe(false);
  });
});
