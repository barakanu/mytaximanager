/**
 * The logbook: what happened, as opposed to how much it cost.
 *
 * An accident, the police, an arrangement with a family, a motorcycle off the
 * road for three weeks, a driver replaced — all of it used to be said in a
 * chat and lost there. The figures kept the cost of the repair and nothing of
 * the story. A log entry is a dated note, attached to a motorcycle, a driver,
 * both, or the fleet, with the photographs that go with it.
 *
 * Pure vocabulary and shape here; the database holds the same list of kinds
 * in a CHECK, and the services write the rows.
 */

/**
 * What kind of thing a note is about. Held as text under a CHECK on
 * `log_entries.kind` (see `enums.ts`).
 */
export const LogEntryKind = {
  /** An accident, a theft, the police, a dispute on the road. */
  INCIDENT: "INCIDENT",
  /** A repair, a service, a part changed, a motorcycle back on the road. */
  MAINTENANCE: "MAINTENANCE",
  /** A word with a driver: a warning, an agreement, a handover, an absence. */
  DRIVER: "DRIVER",
  /** Papers, insurance, a tax paid, an office visited. */
  ADMIN: "ADMIN",
  /** Anything else worth writing down. */
  GENERAL: "GENERAL",
} as const;
export type LogEntryKind = (typeof LogEntryKind)[keyof typeof LogEntryKind];

/** Every kind, in the order the screens offer them. */
export const LOG_ENTRY_KINDS: readonly LogEntryKind[] = Object.values(LogEntryKind);

/** The longest note a row holds. The database refuses more. */
export const MAX_LOG_ENTRY_TEXT = 2000;
