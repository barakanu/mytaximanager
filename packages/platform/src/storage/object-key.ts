/**
 * The name an object is stored under.
 *
 * One format, minted in one place and recognised in one place, so a key handed
 * back by a browser can be told apart from a string somebody typed. Pure: it
 * knows the shape of a key, not what any store does with one. The extensions
 * come from the accepted-type table in `@mtm/domain/attachments`, so a type
 * added there is minted and recognised here without a second edit.
 *
 * Keys are prefixed with the fleet id so one bucket holds
 * every tenant without one fleet's paths colliding with another's. Keys minted
 * before that prefix still validate for download and day recovery.
 */

import { randomUUID } from "node:crypto";
import {
  ACCEPTED_CONTENT_TYPES,
  type AcceptedContentType,
  attachmentExtension,
} from "@mtm/domain/attachments";
import { type BusinessDay, businessDayOrNull } from "@mtm/domain/business-day";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const EXT = ACCEPTED_CONTENT_TYPES.map(attachmentExtension).join("|");
/** `<fleetId>/<yyyy-mm>/<yyyy-mm-dd>/<uuid>.<ext>` — current mint. */
const MINTED_KEY = new RegExp(
  `^${UUID}/\\d{4}-\\d{2}/\\d{4}-\\d{2}-\\d{2}/${UUID}\\.(?:${EXT})$`,
  "i",
);
/** Pre-SaaS mint without a fleet prefix — still served for existing objects. */
const LEGACY_MINTED_KEY = new RegExp(
  `^\\d{4}-\\d{2}/\\d{4}-\\d{2}-\\d{2}/${UUID}\\.(?:${EXT})$`,
  "i",
);

/**
 * The key an object is stored under.
 *
 * Prefixed by fleet, then dated, so a bucket stays browsable by tenant and by
 * month, and random so a key cannot be guessed from another one. The original
 * file name is never used.
 */
export function buildObjectKey(
  contentType: AcceptedContentType,
  day: BusinessDay,
  fleetId: string,
): string {
  return `${fleetId}/${day.slice(0, 7)}/${day}/${randomUUID()}.${attachmentExtension(contentType)}`;
}

/**
 * The operating calendar day encoded as a path prefix.
 *
 * The date also lives as `capturedOn` on the attachment row. This exists so
 * the confirmation step can recover it from a key the browser sends back,
 * without treating the key as a document to parse in SQL. A prefix that is
 * not a day of the calendar (`2026-02/2026-02-30/`) is no day.
 */
export function dayFromObjectKey(objectKey: string): BusinessDay | null {
  const match = new RegExp(`^(?:${UUID}/)?(\\d{4}-\\d{2})/(\\d{4}-\\d{2}-\\d{2})/`, "i").exec(
    objectKey,
  );
  if (!match) return null;
  const [, month, day] = match;
  if (!month || !day || month !== day.slice(0, 7)) return null;
  return businessDayOrNull(day);
}

/**
 * True only for a key this application would mint (or minted before the fleet
 * prefix).
 *
 * Confirmation must refuse anything else: a signed PUT is scoped to one key,
 * but the confirmation call is a separate request, and treating an arbitrary
 * string as a locator would let a client attach someone else's object — or
 * invent a path — to a ledger row.
 */
export function isMintedObjectKey(objectKey: string): boolean {
  return (
    dayFromObjectKey(objectKey) !== null &&
    (MINTED_KEY.test(objectKey) || LEGACY_MINTED_KEY.test(objectKey))
  );
}
