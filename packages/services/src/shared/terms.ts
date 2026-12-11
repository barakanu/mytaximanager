import { currentFleetId, prisma, violatesConstraint } from "@mtm/database";
import { requireCurrentFleetId } from "./require-fleet";
import {
  OPERATION,
  type StoredOperatingTerms,
  operatingStructureBreaches,
  termsFromStorage,
  businessDayToDate,
  dateToBusinessDay,
  todayIn,
  type BusinessDay,
  type OperatingTerms,
} from "@mtm/domain";
import { DomainRefusal, conflict, errorName, invalidInput, refusedInput } from "@mtm/domain/errors";
import type {
  ActivityStartInput,
  OperatingDefaultsInput,
  OperatingStructureInput,
} from "@mtm/domain/validation";
import { log } from "@mtm/platform/observability";
import { recordAuditEvent, requireChangeReason, snapshotFor } from "../audit/events";
import {
  type SnapshotRestore,
  restoredNumber,
  restoredOptionalDay,
  restoredOptionalText,
  restoredText,
} from "../audit/snapshot-values";
import { type Actor, assertFleetManager } from "./actor";
import { earliestRecordedFact, startAfterAFact } from "./activity-start";

/**
 * The deployment's operating terms, read from the `operations` row.
 *
 * The row is the source: the time zone, the
 * currency, the peg and the two defaults a new motorcycle inherits are read
 * from it. The working week is not a term here: it is dated and stored
 * (`fleet/working-weeks.ts`), and the screens read it per day.
 * The migrate step (`upsertOperatingTerms`, `@mtm/database/owner`) creates
 * the row from `OPERATION` when a database has none and never rewrites it;
 * this module is the one writer after that — Settings and a revert, each
 * change on the trail, behind the row's lock. The currency is the one term
 * that stops changing: once any amount is recorded, a new currency would
 * change what every stored integer means, so it is refused here and, for a
 * hand edit, by a trigger.
 *
 * The in-process cache is soft: Settings on the web updates this process
 * immediately, but a long-lived worker (or a second Node process) would
 * otherwise keep yesterday's terms forever. After
 * `OPERATING_TERMS_CACHE_TTL_MS` the next read goes back to the row.
 *
 * `operatingTermsForDisplay` is the one exception, for chrome that renders
 * before anyone is signed in: a database that is down must not take the
 * sign-in page with it, and a time zone shown on an error screen costs
 * nothing if it is the compiled seed.
 */

/**
 * Soft TTL so a worker that cached the terms picks up a Settings change.
 * `MTM_SETTINGS_CACHE=off` reads the row every time, for the end-to-end
 * servers: their database is reset behind them before every spec file.
 */
export const OPERATING_TERMS_CACHE_TTL_MS = process.env.MTM_SETTINGS_CACHE === "off" ? 0 : 60_000;

/** The row as this process last read it: the terms, and the business's first day. */
interface StoredRow {
  readonly terms: OperatingTerms;
  readonly activityStartsOn: BusinessDay;
}

const cached = new Map<string, { readonly row: StoredRow; readonly at: number }>();
/** Bumped by every persist, so a read that began before one cannot put the old terms back. */
let generation = 0;
const loading = new Map<string, Promise<StoredRow>>();
let clock = (): number => Date.now();

/**
 * The stored terms, from this process's soft cache unless `fresh` asks for the
 * row itself: the worker reads its schedule again that way when the fleet's
 * day turns, so a change made a minute before midnight is not missed.
 */
export async function operatingTerms(
  options: { readonly fresh?: boolean; readonly fleetId?: string } = {},
): Promise<OperatingTerms> {
  return (await storedRow(options)).terms;
}

/**
 * The business's first day (`operations.activityStartsOn`): no fact is dated
 * before it, and every calendar stops there. Read with the terms, from the
 * same row and the same cache.
 */
export async function activityStart(
  options: { readonly fresh?: boolean; readonly fleetId?: string } = {},
): Promise<BusinessDay> {
  return (await storedRow(options)).activityStartsOn;
}

/**
 * The first day for rendering only, like `operatingTermsForDisplay`: `null`
 * when the row cannot be read, and a date field is then left without a floor
 * rather than the page without a body.
 */
export async function activityStartForDisplay(): Promise<BusinessDay | null> {
  if (currentFleetId() === undefined) return null;
  try {
    return await activityStart();
  } catch {
    return null;
  }
}

/**
 * The two ends of the fleet's calendar, read once for a page: its first day
 * and today. Every screen that walks back through days stops at the first.
 */
export async function calendarBounds(
  now: Date = new Date(),
  fleetId: string = requireCurrentFleetId(),
): Promise<{ readonly start: BusinessDay; readonly today: BusinessDay }> {
  const row = await storedRow({ fleetId });
  return { start: row.activityStartsOn, today: todayIn(row.terms, now) };
}

async function storedRow(
  options: { readonly fresh?: boolean; readonly fleetId?: string } = {},
): Promise<StoredRow> {
  const fleetId = options.fleetId ?? requireCurrentFleetId();
  const cache = cached.get(fleetId);
  if (!options.fresh && cache && clock() - cache.at < OPERATING_TERMS_CACHE_TTL_MS) {
    return cache.row;
  }
  cached.delete(fleetId);
  const seen = generation;
  const pending = loading.get(fleetId) ?? readStored(fleetId);
  loading.set(fleetId, pending);
  try {
    const row = await pending;
    // A Settings save that landed while this read was in flight is newer than
    // what the read saw: keep it, or the web process would show the figure the
    // manager just replaced for another TTL.
    if (generation === seen) {
      cached.set(fleetId, { row, at: clock() });
    }
    return cached.get(fleetId)?.row ?? row;
  } finally {
    loading.delete(fleetId);
  }
}

/**
 * Operating terms for rendering only, never for arithmetic.
 *
 * Falls back to the compiled `OPERATION` when the table cannot be read, so the
 * root layout and the locale resolver still render an error the reader can act
 * on instead of a blank page.
 */
export async function operatingTermsForDisplay(): Promise<OperatingTerms> {
  // A page nobody signed in to reads no fleet's row: the compiled terms
  // format its prices and its dates.
  if (currentFleetId() === undefined) return OPERATION;
  try {
    return await operatingTerms();
  } catch (error) {
    log("error", "terms.read.failed", { error: errorName(error) });
    return OPERATION;
  }
}

/**
 * The day under way where the fleet operates: today, in its time zone.
 *
 * The clock is read here, as the default a page or an action calls without; a
 * test names the instant instead.
 */
export async function currentBusinessDay(now: Date = new Date()): Promise<BusinessDay> {
  return todayIn(await operatingTerms(), now);
}

/**
 * The one instant a correction happens at, and its business day.
 *
 * A void writes two things that must agree: the reversing lines' date and the
 * record's `voidedAt`. Read from two clocks — the day before the transaction,
 * the instant inside it — a void made across midnight landed on one day in the
 * balances and on the next in every report that asks how a record stood.
 *
 * The terms are the caller's, read before its transaction opened: inside it,
 * behind a row lock, this is a clock reading and nothing else — never a query
 * that could wait for a second connection while the lock is held.
 */
export function correctionMoment(
  terms: OperatingTerms,
  at: Date = new Date(),
): {
  readonly at: Date;
  readonly day: BusinessDay;
} {
  return { at, day: todayIn(terms, at) };
}

/** For tests that rewrite the operations row between cases. */
export function resetOperatingTermsCache(): void {
  cached.clear();
  loading.clear();
  clock = () => Date.now();
}

/** Tests only: freeze or advance the cache clock without sleeping. */
export function setOperatingTermsClockForTests(next: () => number): void {
  clock = next;
}

async function readStored(fleetId: string): Promise<StoredRow> {
  const row = await prisma.operation.findUnique({ where: { fleetId } });
  if (!row) {
    throw new Error(
      "The operating terms are not stored in this database. The migrate step writes them " +
        "(`pnpm db:deploy`, `pnpm db:seed`, or the migrate image).",
    );
  }
  return {
    terms: termsFromStorage(row),
    activityStartsOn: dateToBusinessDay(row.activityStartsOn),
  };
}

/**
 * Whether the books hold an amount anywhere, which fixes their currency and
 * their time zone.
 *
 * Asked of the database's own list (`books_hold_amounts()`, which the triggers
 * guarding both read too), so the form that says why the two are locked and
 * the rule that locks them cannot name different tables.
 */
export async function structureIsFixed(): Promise<boolean> {
  const fleetId = requireCurrentFleetId();
  const [row] = await prisma.$queryRaw<
    { held: boolean }[]
  >`SELECT books_hold_amounts(${fleetId}::uuid) AS held`;
  return row?.held === true;
}

/** Changes the two figures a new motorcycle inherits. */
export async function updateOperatingDefaults(
  input: OperatingDefaultsInput,
  actor: Actor,
  now: Date = new Date(),
): Promise<OperatingTerms> {
  await assertFleetManager(actor);
  const reason = requireChangeReason(input.reason);
  return writeOperatingTerms(
    (current) => ({
      ...current,
      defaultDailyTarget: input.defaultDailyTarget,
      defaultMaintenanceShare: input.defaultMaintenanceShare,
    }),
    { actorId: actor.id, fleetId: actor.fleetId, reason, action: "UPDATE", now },
  );
}

/**
 * Changes the fleet's time zone, its currency and its peg.
 *
 * The zone and the currency change only while no amount is recorded anywhere —
 * the question `structureIsFixed` answers, asked again inside the write and
 * held by a trigger each. Amounts are bare integers in the currency, and the
 * zone is what every stored day and instant is read in: a new one would move
 * "today", the end of a day a balance is cut at, and the reminders' hours
 * under dates already written. The peg converts what is sent from now on: a
 * contribution already recorded keeps the amounts it was written with, so it
 * changes at any time.
 */
export async function updateOperatingStructure(
  input: OperatingStructureInput,
  actor: Actor,
  now: Date = new Date(),
): Promise<OperatingTerms> {
  await assertFleetManager(actor);
  const reason = requireChangeReason(input.reason);
  return writeOperatingTerms(
    (current) => ({
      ...current,
      timeZone: input.timeZone,
      currencyCode: input.currency.code,
      minorUnitExponent: input.currency.minorUnitExponent,
      foreignCurrencyCode: input.fixedRate?.foreignCode ?? null,
      foreignMinorUnitExponent: input.fixedRate?.foreignMinorUnitExponent ?? null,
      pegScaled: input.fixedRate ? BigInt(input.fixedRate.scaledRate) : null,
    }),
    { actorId: actor.id, fleetId: actor.fleetId, reason, action: "UPDATE", now },
  );
}

/**
 * Moves the business's first day, which every calendar stops at and no fact
 * may precede.
 *
 * Earlier, always, for books typed in after the fact; later, only up to the
 * earliest fact already recorded (`earliest_recorded_fact()`, which the
 * trigger guarding the column reads too), and never past today.
 */
export async function updateActivityStart(
  input: ActivityStartInput,
  actor: Actor,
  now: Date = new Date(),
): Promise<BusinessDay> {
  await assertFleetManager(actor);
  const reason = requireChangeReason(input.reason);
  await writeOperatingTerms(
    (current) => ({ ...current, activityStartsOn: input.activityStartsOn }),
    { actorId: actor.id, fleetId: actor.fleetId, reason, action: "UPDATE", now },
  );
  return input.activityStartsOn;
}

/**
 * Puts the terms back as a change on the trail found them, for
 * `revertChange`: the same write as Settings', recorded as a REVERT. A
 * snapshot written before the zone, the currency or the peg were editable
 * carries them too — every Operation snapshot does — so all are put back; a
 * currency that has not moved is left alone, and one that has is refused
 * like any other change of it once money exists. The first day is put back
 * when the snapshot holds one, and refused like Settings' change of it.
 */
export async function restoreOperatingTerms(
  { snapshot, reason, actor }: SnapshotRestore,
  now: Date = new Date(),
): Promise<void> {
  await assertFleetManager(actor);
  const pegScaled = restoredOptionalText(snapshot.pegScaled);
  const foreignExponent = snapshot.foreignMinorUnitExponent;
  const activityStartsOn = restoredOptionalDay(snapshot.activityStartsOn);
  await writeOperatingTerms(
    () => ({
      timeZone: restoredText(snapshot.timeZone),
      currencyCode: restoredText(snapshot.currencyCode),
      minorUnitExponent: restoredNumber(snapshot.minorUnitExponent),
      defaultDailyTarget: restoredNumber(snapshot.defaultDailyTarget),
      defaultMaintenanceShare: restoredNumber(snapshot.defaultMaintenanceShare),
      foreignCurrencyCode: restoredOptionalText(snapshot.foreignCurrencyCode),
      foreignMinorUnitExponent: typeof foreignExponent === "number" ? foreignExponent : null,
      pegScaled: pegScaled === null ? null : BigInt(pegScaled),
      // A snapshot taken before the first day was stored leaves it where it is.
      ...(activityStartsOn ? { activityStartsOn } : {}),
    }),
    { actorId: actor.id, fleetId: actor.fleetId, reason, action: "REVERT", now },
  );
}

/** What the zone, the currency and the peg of a row about to be written break, each on its field. */
function structureBreaches(row: StoredOperatingTerms) {
  const pegged =
    row.foreignCurrencyCode !== null &&
    row.foreignMinorUnitExponent !== null &&
    row.pegScaled !== null;
  return operatingStructureBreaches({
    timeZone: row.timeZone,
    currency: { code: row.currencyCode, minorUnitExponent: row.minorUnitExponent },
    fixedRate: pegged
      ? {
          foreignCode: row.foreignCurrencyCode!,
          foreignMinorUnitExponent: row.foreignMinorUnitExponent!,
          scaledRate: Number(row.pegScaled),
        }
      : null,
  });
}

/** The refusal of a currency change once the books hold an amount, on its field. */
function currencyFixed() {
  return invalidInput(
    "validation.currencyFixedOnceMoneyExists",
    "The currency cannot change once an amount is recorded",
    { field: "currencyCode" },
  );
}

/** A row the writer is asked for: the terms, and a first day when it moves. */
type WantedRow = StoredOperatingTerms & { readonly activityStartsOn?: BusinessDay };

/** The terms of a stored row, without its first day or its timestamps. */
function storedTermsOf(row: StoredOperatingTerms): StoredOperatingTerms {
  return {
    timeZone: row.timeZone,
    currencyCode: row.currencyCode,
    minorUnitExponent: row.minorUnitExponent,
    defaultDailyTarget: row.defaultDailyTarget,
    defaultMaintenanceShare: row.defaultMaintenanceShare,
    foreignCurrencyCode: row.foreignCurrencyCode,
    foreignMinorUnitExponent: row.foreignMinorUnitExponent,
    pegScaled: row.pegScaled,
  };
}

/** The refusal of a time zone change once the books hold an amount, on its field. */
function timeZoneFixed() {
  return invalidInput(
    "validation.timeZoneFixedOnceMoneyExists",
    "The time zone cannot change once an amount is recorded",
    { field: "timeZone" },
  );
}

/**
 * The application's one writer of the `operations` row: the row as it stood
 * and as it was left on the trail, behind the row's lock. The next terms are
 * judged whole before anything is written, each figure refused with its own
 * key; a zone or a currency that moves is refused once the books hold an
 * amount. This
 * process sees the new terms at once; another one when its soft cache runs
 * out.
 */
async function writeOperatingTerms(
  change: (current: StoredOperatingTerms) => WantedRow,
  meta: {
    readonly actorId: string;
    readonly fleetId: string;
    readonly reason: string;
    readonly action: "UPDATE" | "REVERT";
    /** The instant of the change: a first day moved is judged against its day. */
    readonly now: Date;
  },
): Promise<OperatingTerms> {
  let next: StoredRow | undefined;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM operations WHERE "fleetId" = ${meta.fleetId}::uuid FOR NO KEY UPDATE`;
      const before = await tx.operation.findUnique({ where: { fleetId: meta.fleetId } });
      if (!before) throw conflict("correction.notReversible", "The operating terms are not stored");
      const wanted = change(storedTermsOf(before));
      const startedOn = dateToBusinessDay(before.activityStartsOn);
      const activityStartsOn = wanted.activityStartsOn ?? startedOn;
      const [breach] = structureBreaches(wanted);
      if (breach) throw invalidInput(breach.messageKey, breach.message, { field: breach.field });
      let terms: OperatingTerms;
      try {
        terms = termsFromStorage(wanted);
      } catch (error) {
        if (error instanceof DomainRefusal) throw refusedInput(error);
        throw error;
      }
      next = { terms, activityStartsOn };
      if (activityStartsOn !== startedOn) {
        assertNotInTheFuture(activityStartsOn, todayIn(terms, meta.now), "activityStartsOn");
        const earliest = await earliestRecordedFact(tx, meta.fleetId);
        if (earliest !== null && activityStartsOn > earliest) throw startAfterAFact(earliest);
      }
      const zoneMoves = wanted.timeZone !== before.timeZone;
      const currencyMoves =
        wanted.currencyCode !== before.currencyCode ||
        wanted.minorUnitExponent !== before.minorUnitExponent;
      if (zoneMoves || currencyMoves) {
        const [row] = await tx.$queryRaw<
          { held: boolean }[]
        >`SELECT books_hold_amounts(${meta.fleetId}::uuid) AS held`;
        if (row?.held) throw zoneMoves ? timeZoneFixed() : currencyFixed();
      }
      const after = await tx.operation.update({
        where: { fleetId: meta.fleetId },
        data: {
          timeZone: wanted.timeZone,
          currencyCode: wanted.currencyCode,
          minorUnitExponent: wanted.minorUnitExponent,
          defaultDailyTarget: wanted.defaultDailyTarget,
          defaultMaintenanceShare: wanted.defaultMaintenanceShare,
          foreignCurrencyCode: wanted.foreignCurrencyCode,
          foreignMinorUnitExponent: wanted.foreignMinorUnitExponent,
          pegScaled: wanted.pegScaled,
          activityStartsOn: businessDayToDate(activityStartsOn),
        },
      });
      await recordAuditEvent(tx, {
        actorId: meta.actorId,
        action: meta.action,
        entityType: "Operation",
        entityId: meta.fleetId,
        reason: meta.reason,
        lineageId: meta.fleetId,
        before: snapshotFor("Operation", before),
        after: snapshotFor("Operation", after),
      });
    });
  } catch (error) {
    // A write that raced the first amount into the books meets the trigger.
    if (violatesConstraint(error, "operations_currency_fixed_once_money_exists")) {
      throw currencyFixed();
    }
    if (violatesConstraint(error, "operations_time_zone_fixed_once_money_exists")) {
      throw timeZoneFixed();
    }
    if (violatesConstraint(error, "operations_time_zone_known")) {
      throw invalidInput("validation.timeZoneUnknown", "Unknown time zone", { field: "timeZone" });
    }
    // A write that raced a fact dated before the new first day into the books.
    if (violatesConstraint(error, "operations_activity_starts_before_every_fact")) {
      const earliest = await earliestRecordedFact(prisma, meta.fleetId);
      if (earliest) throw startAfterAFact(earliest);
    }
    throw error;
  }
  generation += 1;
  cached.set(meta.fleetId, { row: next!, at: clock() });
  return next!.terms;
}

/**
 * Refuses a date the fleet has not reached yet, against the `today` the caller
 * read once for the whole request.
 *
 * Nothing that has not happened can be recorded: tomorrow's takings are not in
 * today's books, and a service date typed ahead would count days towards a
 * target before the motorcycle could earn them. The check belongs to the
 * services rather than the validation schema because "in the future" is a
 * question about the fleet's own calendar — `todayIn(terms, now)`, never the
 * device's clock or a partner's zone twelve hours ahead.
 *
 * `field` names the form field the day came from, when the writer knows it. A
 * fleet record carries several dates, and a refusal that only said "a day to
 * come cannot be recorded" left the person typing to guess which of the three
 * it meant; the form places a refusal that names its field under that field.
 */
export function assertNotInTheFuture(day: BusinessDay, today: BusinessDay, field?: string): void {
  if (day > today) {
    throw invalidInput(
      "validation.futureDate",
      `${day} is after the current operating day (${today})`,
      {
        day: today,
        ...(field ? { field } : {}),
      },
    );
  }
}
