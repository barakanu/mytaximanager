import {
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
  createServer,
} from "node:http";
import type { AddressInfo } from "node:net";
import { vi } from "vitest";
import { resetStorageClient } from "../objects";

/**
 * An S3-compatible object store small enough to read, served from this process.
 *
 * The attachment flow is a handful of conversations with storage — sign a PUT,
 * head the object, copy it out of the uploader's reach, read its first bytes,
 * sign a GET — and the suite has to run where there is no RustFS at all.
 * Stubbing `@mtm/platform/storage` would leave its signing and its reading of a HEAD
 * untested; this answers the handful of requests the real client makes, over
 * HTTP, so everything above the socket is the code that ships.
 *
 * It does not check signatures: what a signature covers is asserted on the
 * signed URL itself (and was checked against RustFS when it was written: a PUT
 * naming another type than the signed one is refused 403). Path-style only,
 * which is what the application configures.
 *
 * Exported as `@mtm/platform/storage/testing` for the services suite, and used by this
 * package's own tests of `objects.ts`. A suite starts it once (`beforeAll`),
 * calls `reset` before each test, and stops it at the end (`afterAll`).
 */

export interface StoredObject {
  readonly contentType: string;
  readonly sizeBytes: number;
  /** What was uploaded. Absent for an object `place`d without bytes. */
  readonly bytes?: Uint8Array;
  readonly etag?: string;
}

let versions = 0;
const nextEtag = () => `"v${++versions}"`;

export class FakeObjectStore {
  readonly bucket = "mtm-test-photos";
  readonly objects = new Map<string, StoredObject>();
  readonly requests: { method: string; path: string; headers: IncomingHttpHeaders }[] = [];
  /** Keys whose HEAD and DELETE are answered 403, as a store refusing the application would. */
  readonly refusing = new Set<string>();
  /** Keys whose GET fails 500, as a store that falls over mid-read would. */
  readonly refusingReads = new Set<string>();
  /** The bucket as the operator has not yet created it: HeadBucket answers 404. */
  bucketMissing = false;
  /**
   * Called when a copy arrives, or a read that names the version it copies
   * (`If-Match`), before its precondition is read: a racing upload.
   */
  beforeCopy: ((sourceKey: string) => void) | null = null;

  private server = createServer((request, response) => this.answer(request, response));
  endpoint = "";

  /** Starts listening. `reset` points the storage settings here, test by test. */
  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    const { port } = this.server.address() as AddressInfo;
    this.endpoint = `http://127.0.0.1:${port}`;
  }

  /** Stops, and drops the clients that were talking to it. */
  async stop(): Promise<void> {
    resetStorageClient();
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /**
   * Empties the store and points the storage settings at it, for one test.
   *
   * Through `vi.stubEnv`, which the shared vitest configuration undoes before
   * the next test starts: the settings last as long as the test that asked for
   * them, and a suite that never stops the store still hands the next file the
   * environment it found. The clients built from whatever the settings named
   * before are dropped.
   */
  reset(): void {
    this.objects.clear();
    this.requests.length = 0;
    this.refusing.clear();
    this.refusingReads.clear();
    this.bucketMissing = false;
    this.beforeCopy = null;

    const settings = {
      STORAGE_ENDPOINT: this.endpoint,
      STORAGE_BUCKET: this.bucket,
      STORAGE_ACCESS_KEY: "fake-access-key",
      STORAGE_SECRET_KEY: "fake-secret-key",
      // Whatever `.env` says about these would point the clients elsewhere.
      STORAGE_PUBLIC_URL: undefined,
      STORAGE_REGION: undefined,
      STORAGE_FORCE_PATH_STYLE: undefined,
    };
    for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
    resetStorageClient();
  }

  /** Puts an object in place without an upload, to describe what arrived. */
  place(key: string, object: StoredObject): void {
    this.objects.set(key, { etag: nextEtag(), ...object });
  }

  /** Sends bytes to a signed upload URL, as the browser does. */
  async upload(url: string, contentType: string, bytes: Uint8Array): Promise<number> {
    const response = await fetch(url, {
      method: "PUT",
      headers: { "content-type": contentType },
      body: bytes,
    });
    return response.status;
  }

  private objectKey(pathname: string): string | null {
    const prefix = `/${this.bucket}/`;
    if (!pathname.startsWith(prefix)) return null;
    return decodeURIComponent(pathname.slice(prefix.length));
  }

  private answer(request: IncomingMessage, response: ServerResponse): void {
    const url = new URL(request.url ?? "/", this.endpoint);
    const method = request.method ?? "GET";
    this.requests.push({ method, path: url.pathname, headers: request.headers });

    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      if (url.pathname === `/${this.bucket}` || url.pathname === `/${this.bucket}/`) {
        // HeadBucket: the only bucket call the application makes.
        response.writeHead(this.bucketMissing ? 404 : 200).end();
        return;
      }

      const key = this.objectKey(url.pathname);
      if (key === null) {
        response.writeHead(404, { "content-type": "application/xml" }).end();
        return;
      }

      switch (method) {
        case "PUT": {
          const copySource = request.headers["x-amz-copy-source"];
          if (typeof copySource === "string") {
            this.copy(key, copySource, request, response);
            return;
          }
          const body = Buffer.concat(chunks);
          const etag = nextEtag();
          this.objects.set(key, {
            contentType: request.headers["content-type"] ?? "application/octet-stream",
            sizeBytes: body.length,
            bytes: new Uint8Array(body),
            etag,
          });
          response.writeHead(200, { etag }).end();
          return;
        }
        case "GET": {
          if (this.refusingReads.has(key)) {
            response.writeHead(500, { "content-type": "application/xml" }).end();
            return;
          }
          const ifMatch = request.headers["if-match"];
          if (typeof ifMatch === "string") this.beforeCopy?.(key);
          const object = this.objects.get(key);
          if (!object) {
            response.writeHead(404, { "content-type": "application/xml" }).end();
            return;
          }
          if (typeof ifMatch === "string" && ifMatch !== object.etag) {
            response
              .writeHead(412, { "content-type": "application/xml" })
              .end("<Error><Code>PreconditionFailed</Code></Error>");
            return;
          }
          const bytes = object.bytes ?? new Uint8Array(object.sizeBytes);
          const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? "");
          const slice = range ? bytes.subarray(Number(range[1]), Number(range[2]) + 1) : bytes;
          response
            .writeHead(range ? 206 : 200, {
              "content-type": object.contentType,
              "content-length": String(slice.length),
              etag: object.etag ?? '"fake"',
            })
            .end(Buffer.from(slice));
          return;
        }
        case "HEAD": {
          if (this.refusing.has(key)) {
            response.writeHead(403).end();
            return;
          }
          const object = this.objects.get(key);
          if (!object) {
            response.writeHead(404).end();
            return;
          }
          response
            .writeHead(200, {
              "content-type": object.contentType,
              "content-length": String(object.sizeBytes),
              etag: object.etag ?? '"fake"',
            })
            .end();
          return;
        }
        case "DELETE": {
          if (this.refusing.has(key)) {
            response.writeHead(403).end();
            return;
          }
          this.objects.delete(key);
          response.writeHead(204).end();
          return;
        }
        default:
          response.writeHead(405).end();
      }
    });
  }

  /** CopyObject: the source named by header, copied only if it still matches. */
  private copy(
    key: string,
    copySource: string,
    request: IncomingMessage,
    response: ServerResponse,
  ): void {
    const sourcePath = decodeURIComponent(copySource.replace(/^\//, ""));
    const sourceKey = sourcePath.startsWith(`${this.bucket}/`)
      ? sourcePath.slice(this.bucket.length + 1)
      : null;
    this.beforeCopy?.(sourceKey ?? "");
    const source = sourceKey === null ? undefined : this.objects.get(sourceKey);
    if (!source) {
      response
        .writeHead(404, { "content-type": "application/xml" })
        .end("<Error><Code>NoSuchKey</Code></Error>");
      return;
    }
    const ifMatch = request.headers["x-amz-copy-source-if-match"];
    if (typeof ifMatch === "string" && ifMatch !== source.etag) {
      response
        .writeHead(412, { "content-type": "application/xml" })
        .end("<Error><Code>PreconditionFailed</Code></Error>");
      return;
    }
    const replace = request.headers["x-amz-metadata-directive"] === "REPLACE";
    const etag = nextEtag();
    this.objects.set(key, {
      ...source,
      contentType:
        replace && typeof request.headers["content-type"] === "string"
          ? request.headers["content-type"]
          : source.contentType,
      etag,
    });
    response
      .writeHead(200, { "content-type": "application/xml" })
      .end(
        `<?xml version="1.0" encoding="UTF-8"?><CopyObjectResult><ETag>${etag}</ETag>` +
          `<LastModified>${new Date().toISOString()}</LastModified></CopyObjectResult>`,
      );
  }
}
