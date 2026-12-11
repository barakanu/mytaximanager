/**
 * What the database said no to, read from the error Prisma raised.
 *
 * Every guarantee the schema declares — a unique index, a CHECK, an EXCLUDE,
 * a trigger — surfaces as an error whose shape depends on how Prisma reached
 * the database. The functions here are the one place that shape is known:
 * the domain deals in message keys and the services in `AppError`, and
 * neither needs to remember that a duplicate is `P2002` or that a CHECK is
 * `23514`. Getting this wrong does not fail loudly — it silently turns a
 * duplicate into an unknown failure, and idempotence stops working without
 * anything looking broken.
 */

/** Narrow unknown to a plain object without comparing typed values to null. */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== "object") return undefined;
  return value as Record<string, unknown>;
}

/**
 * Names of the constraints a unique violation could have hit.
 *
 * Prisma reports this differently depending on how it reaches the database.
 * The classic engine fills `meta.target`; a driver adapter — which this
 * application uses — reports the raw PostgreSQL constraint under
 * `meta.driverAdapterError`. Both are read here, because relying on only one
 * silently turns "this was a duplicate" into "this was an unknown failure".
 */
function violatedConstraints(error: unknown): string[] {
  const record = asRecord(error);
  if (!record) return [];
  const meta = asRecord(record.meta);
  if (!meta) return [];

  const names: string[] = [];

  const target = meta.target;
  if (typeof target === "string") names.push(target);
  else if (Array.isArray(target)) names.push(...target.map(String));

  const adapter = asRecord(meta.driverAdapterError);
  const cause = asRecord(adapter?.cause);
  const constraint = asRecord(cause?.constraint);
  if (constraint) {
    if (typeof constraint.index === "string") names.push(constraint.index);
    if (Array.isArray(constraint.fields)) names.push(...constraint.fields.map(String));
  }

  return names;
}

/** PostgreSQL unique-constraint violation, as surfaced by Prisma. */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  const record = asRecord(error);
  if (!record) return false;
  if (record.code !== "P2002") return false;
  if (!constraint) return true;
  return violatedConstraints(error).some((name) => name.includes(constraint));
}

/**
 * True when the failure names a specific database constraint.
 *
 * Not every guarantee is a unique index: overlapping assignments are refused by
 * an EXCLUDE constraint, and money facts by CHECKs and triggers. Those surface
 * with the constraint name buried in the driver's message rather than in
 * `meta.target`, so it is read out of both — and out of the message as a last
 * resort.
 *
 * Matching the name, never a phrase from the message: PostgreSQL translates its
 * messages, and a match on English wording is a match that stops working the
 * day the server's locale changes.
 */
export function violatesConstraint(error: unknown, constraint: string): boolean {
  if (violatedConstraints(error).some((name) => name.includes(constraint))) return true;

  const record = asRecord(error);
  if (!record) return false;
  const meta = asRecord(record.meta);
  const candidates = [
    record.message,
    meta?.message,
    meta?.cause,
    asRecord(meta?.driverAdapterError)?.cause,
  ];
  return candidates.some((value) => typeof value === "string" && value.includes(constraint));
}

/**
 * The suffix every trigger that refuses a fact dated before the activity's
 * first day is named with: `revenues_dated_from_the_activity_start`,
 * `drivers_dated_from_the_activity_start`, one per table of facts.
 */
const BEFORE_ACTIVITY_START = "_dated_from_the_activity_start";

/** The trigger's own sentence: its name, then the first day as it stood. */
const FIRST_DAY_SAID = new RegExp(
  `${BEFORE_ACTIVITY_START}: the activity starts on (\\d{4}-\\d{2}-\\d{2})`,
);

/**
 * The activity's first day, as the database said it, when it refused a fact
 * dated before it; `null` for any other failure.
 *
 * The services refuse the same fact first, against the day they read
 * (`validation.beforeActivityStart`); the database refuses the one written
 * while the first day was being moved later, which the services' reading
 * could not see. Both are one refusal to the reader, and it names the first
 * day. The trigger writes that day into its message as `YYYY-MM-DD` behind
 * its own name — the trigger's words, not PostgreSQL's, so no server locale
 * changes them — and it is read back from there, the only place a trigger's
 * refusal carries anything.
 */
export function activityStartRefusal(error: unknown): string | null {
  const record = asRecord(error);
  const meta = asRecord(record?.meta);
  const cause = asRecord(asRecord(meta?.driverAdapterError)?.cause) ?? asRecord(record?.cause);
  for (const text of [
    record?.message,
    meta?.message,
    meta?.cause,
    cause?.originalMessage,
    cause?.message,
  ]) {
    const day = typeof text === "string" ? FIRST_DAY_SAID.exec(text)?.[1] : undefined;
    if (day) return day;
  }
  return null;
}

/**
 * Violation of a guarantee declared in the database (CHECK, EXCLUDE, trigger).
 *
 * Reaching one of these means a business rule was bypassed somewhere upstream —
 * the write will never succeed on retry. Callers that report outcomes to the
 * offline queue (`/api/sync`) must treat this as a permanent refusal, not a
 * transient `failed`. Named lookups stay on `violatesConstraint`; this only
 * answers "was it a guarantee at all?".
 *
 * Codes: Prisma `P2004` (constraint failed); PostgreSQL `23514` (CHECK),
 * `23P01` (EXCLUDE) and `P0001` — `raise_exception`, what every trigger of the
 * schema raises when it refuses a row (`RAISE EXCEPTION` with no code of its
 * own), and nothing in PostgreSQL raises by itself. A SQLSTATE counts as
 * Prisma's code, as the driver adapter's `originalCode` — under
 * `meta.driverAdapterError` for a statement, or on the adapter's own error
 * for a deferred trigger that refuses at COMMIT — or buried in a `P2010`
 * message. Bare `P2010` is too broad (a connection blip can wear it). Unique
 * violations (`P2002` / `23505`) are `isUniqueViolation`, not this.
 */
export function isDatabaseGuaranteeViolation(error: unknown): boolean {
  const record = asRecord(error);
  if (!record) return false;
  const code = record.code;
  if (code === "P2004" || isGuaranteeSqlState(code)) return true;
  return namedGuaranteeSqlState(record);
}

/**
 * A write the database will refuse again on every retry.
 *
 * Unique indexes, CHECKs, EXCLUDEs and the triggers that keep money facts
 * honest all land here. Callers that choose between "reject for good" and
 * "retry later" use this once, rather than re-listing the codes.
 */
export function isPermanentDatabaseRefusal(error: unknown): boolean {
  return isUniqueViolation(error) || isDatabaseGuaranteeViolation(error);
}

/** PostgreSQL SQLSTATEs of a guarantee: CHECK, EXCLUDE, and a trigger's refusal. */
const GUARANTEE_SQLSTATES: readonly string[] = ["23514", "23P01", "P0001"];

function isGuaranteeSqlState(value: unknown): boolean {
  return typeof value === "string" && GUARANTEE_SQLSTATES.includes(value);
}

/**
 * True when a guarantee's SQLSTATE is named on the error: as the adapter's
 * `originalCode` — a statement's error carries the adapter's under
 * `meta.driverAdapterError`, a deferred trigger's refusal at COMMIT is the
 * adapter's error itself — or buried in a Prisma `P2010` message.
 */
function namedGuaranteeSqlState(record: Record<string, unknown>): boolean {
  const meta = asRecord(record.meta);
  const adapter = asRecord(meta?.driverAdapterError) ?? record;
  const cause = asRecord(adapter.cause);
  if (isGuaranteeSqlState(cause?.originalCode)) return true;

  const candidates = [record.message, meta?.message, meta?.cause, cause?.message];
  return candidates.some(
    (value) =>
      typeof value === "string" && GUARANTEE_SQLSTATES.some((state) => value.includes(state)),
  );
}
