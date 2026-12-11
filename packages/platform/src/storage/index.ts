/**
 * Object storage for photographs and documents.
 *
 * A repair invoice, a transfer receipt, a registration document: proof that a
 * figure in the ledger corresponds to something that happened. These are the
 * only large objects the system holds, and they are the reason it does not keep
 * them in PostgreSQL — a row is a fact, a photograph is a file.
 *
 * Stored in [RustFS](https://github.com/rustfs/rustfs) over the S3 API.
 * The application does not relay the bytes: it signs a short-lived URL, the
 * browser talks to RustFS, then a row is recorded once the object is there.
 * It reads a photograph back once, on confirmation, to write the copy it
 * records without its metadata.
 */

export { buildObjectKey, dayFromObjectKey, isMintedObjectKey } from "./object-key";
export {
  type UploadTicket,
  configuredBucket,
  copyObject,
  createDownloadUrl,
  createUploadTicket,
  deleteObject,
  inspectObject,
  isPreconditionFailed,
  putObject,
  readObject,
  readObjectStart,
  storageIsReachable,
} from "./objects";
export { isStorageConfigured } from "./settings";
