/**
 * How every S3 client in this package is built.
 *
 * Shared by the application's cached clients and the one-shot bucket probe in
 * `scripts/ensure-bucket.ts`, so RustFS-compatible options cannot drift.
 */

import { S3Client } from "@aws-sdk/client-s3";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import type { StorageSettings } from "./settings";

/** Bound how long a call waits on the object store. */
const STORAGE_CONNECT_TIMEOUT_MS = 5_000;
const STORAGE_REQUEST_TIMEOUT_MS = 15_000;

export function createS3Client(endpoint: string, settings: StorageSettings): S3Client {
  return new S3Client({
    endpoint,
    region: settings.region,
    forcePathStyle: settings.forcePathStyle,
    credentials: {
      accessKeyId: settings.accessKeyId,
      secretAccessKey: settings.secretAccessKey,
    },
    // RustFS is S3-compatible, not AWS. The SDK's default CRC64 checksums are
    // an AWS-only requirement and make a perfectly good PutObject look corrupt.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    maxAttempts: 2,
    requestHandler: new NodeHttpHandler({
      connectionTimeout: STORAGE_CONNECT_TIMEOUT_MS,
      requestTimeout: STORAGE_REQUEST_TIMEOUT_MS,
    }),
  });
}
