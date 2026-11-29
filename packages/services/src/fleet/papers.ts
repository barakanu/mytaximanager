import { type MotorcyclePaperModel, prisma } from "@mtm/database";
import {
  type BusinessDay,
  type FleetSettings,
  PAPER_KINDS,
  type PaperKind,
  type PaperCoverage,
  type PaperStatus,
  businessDayToDate,
  isInService,
  paperCoverage,
} from "@mtm/domain";
import { invalidInput } from "@mtm/domain/errors";
import type { PaperInput } from "@mtm/domain/validation";
import { requireChangeReason } from "../audit/events";
import {
  type SnapshotRestore,
  restoredOptionalDay,
  restoredOptionalText,
  restoredText,
} from "../audit/snapshot-values";
import type { Actor } from "../shared/actor";
import { assertFleetManager } from "../shared/actor";
import { fleetSettings } from "../shared/fleet-settings";
import { assertNotInTheFuture } from "../shared/terms";
import { type MasterData, createMasterData, updateMasterData } from "./master-data";
import { FLEET_DATES, fleetDatesOf } from "./motorcycles";
import {
  comparePaperAlertSeverity,
  isWorryingPaperState,
  paperBodyFromRow,
  paperBookOf,
  paperFieldsFromInput,
} from "./paper-views";
import { assertRecordsExist } from "./references";
import { closeAnsweredRenewals } from "./renewals";
import { standDownsOn } from "./stand-down-records";

/**
 * The papers a motorcycle rides under: recorded, corrected with a reason, and
 * read back as what still covers the fleet today.
 *
 * A paper is never deleted. A renewal is a new row, and the row it replaces
 * stays as the record of what covered the motorcycle until then — which is
 * also why every read here asks the domain which paper of a kind is current
 * rather than assuming the last one written.
 */

export interface PaperRecord {
  readonly id: string;
  readonly motorcycleId: string;
  readonly kind: PaperKind;
  /** What an OTHER paper is; null for the named kinds. */
  readonly label: string | null;
  readonly issuedOn: BusinessDay | null;
  readonly expiresOn: BusinessDay | null;
  readonly reference: string | null;
  readonly notes: string | null;
}

/** The screens' order: by kind as the domain lists them, latest term first. */
const KIND_ORDER = new Map(PAPER_KINDS.map((kind, index) => [kind, index]));

/**
 * A motorcycle's papers, at most `limit` of them: the latest terms first, then
 * put in the domain's kind order. A renewal adds a row and keeps the old one,
 * so a motorcycle's papers only grow.
 */
export async function listPapers(motorcycleId: string, limit: number): Promise<PaperRecord[]> {
  const rows = await prisma.motorcyclePaper.findMany({
    where: { motorcycleId },
    take: limit,
    // Ordered here by what the database can order by; the kind order is the
    // domain's, applied below.
    orderBy: [{ expiresOn: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
  });
  return rows
    .map(toPaperView)
    .sort((a, b) => (KIND_ORDER.get(a.kind) ?? 0) - (KIND_ORDER.get(b.kind) ?? 0));
}

/**
 * A validated paper form: with the id of the paper it corrects, and why.
 */
export type SavePaperInput = PaperInput & {
  readonly id?: string;
  /** Why the paper is being corrected. Required when `id` is set. */
  readonly reason?: string;
};

/**
 * Records a paper, or corrects one already recorded.
 *
 * The day a paper was issued has happened; the day it expires is a term and
 * lies ahead by nature, so only the former meets the fleet's calendar. A
 * correction stays with its motorcycle: moving a paper to another motorcycle
 * would rewrite which one was covered, and that is a new paper on the other.
 *
 * A new paper that takes over its kind is a renewal, and closes the renewal
 * task the worker opened for the paper it replaces (`closeAnsweredRenewals`),
 * in the same transaction.
 */
export async function savePaper(
  input: SavePaperInput,
  actor: Actor,
  today: BusinessDay,
  now: Date = new Date(),
): Promise<{ readonly id: string }> {
  await assertFleetManager(actor);
  if (input.issuedOn) assertNotInTheFuture(input.issuedOn, today, "issuedOn");
  const id = input.id;
  const reason = id ? requireChangeReason(input.reason) : null;

  const data = paperFieldsFromInput(input);

  return prisma.$transaction(async (tx) => {
    if (id && reason) {
      await updateMasterData(tx, PAPER, id, { actorId: actor.id, reason }, (before) => {
        if (before.motorcycleId !== input.motorcycleId) {
          throw invalidInput("errors.INVALID_INPUT", "A paper stays with its motorcycle");
        }
        return tx.motorcyclePaper.update({ where: { id }, data });
      });
      return { id };
    }

    await assertRecordsExist(tx, { motorcycleId: input.motorcycleId });
    const created = await createMasterData(tx, PAPER, actor.id, () =>
      tx.motorcyclePaper.create({ data: { ...data, motorcycleId: input.motorcycleId } }),
    );
    await closeAnsweredRenewals(tx, created, { actorId: actor.id, now });
    return { id: created.id };
  });
}

/**
 * Puts a paper back as a change on its trail found it, for `revertChange`.
 * Its motorcycle is not written back: a paper stays with the one it was
 * recorded for, as `savePaper` refuses to move it. Recorded as a REVERT.
 */
export async function restorePaper({
  id,
  snapshot,
  reason,
  actor,
  today,
}: SnapshotRestore): Promise<void> {
  await assertFleetManager(actor);
  const issuedOn = restoredOptionalDay(snapshot.issuedOn);
  if (issuedOn) assertNotInTheFuture(issuedOn, today, "issuedOn");
  const expiresOn = restoredOptionalDay(snapshot.expiresOn);
  const change = { actorId: actor.id, reason, action: "REVERT" as const };

  await prisma.$transaction((tx) =>
    updateMasterData(tx, PAPER, id, change, () =>
      tx.motorcyclePaper.update({
        where: { id },
        data: {
          kind: restoredText(snapshot.kind),
          label: restoredOptionalText(snapshot.label),
          issuedOn: issuedOn ? businessDayToDate(issuedOn) : null,
          expiresOn: expiresOn ? businessDayToDate(expiresOn) : null,
          reference: restoredOptionalText(snapshot.reference),
          notes: restoredOptionalText(snapshot.notes),
        },
      }),
    ),
  );
}

// ------------------------------------------------------------- What covers the fleet

export type MotorcyclePaperState = PaperCoverage<PaperKind>;

/**
 * What the fleet's settings say about papers: how far ahead one reads as
 * expiring, and which kinds every motorcycle must carry.
 */
export type PaperRules = Pick<FleetSettings, "paperWarningDays" | "expectedPaperKinds">;

/**
 * The standing of each kind a motorcycle holds a paper for — and of each kind
 * it is expected to, whether or not it does. In the domain's kind order.
 */
export function paperStates(
  papers: readonly PaperRecord[],
  today: BusinessDay,
  rules: PaperRules,
): MotorcyclePaperState[] {
  return paperCoverage(
    papers,
    PAPER_KINDS,
    rules.expectedPaperKinds,
    today,
    rules.paperWarningDays,
  );
}

/** One motorcycle's papers as its screen shows them. */
export interface PaperBook {
  /** The kinds it holds or is expected to, each read from its paper in force. */
  readonly current: readonly MotorcyclePaperState[];
  /** The papers those replaced, newest first, each with its own standing. */
  readonly earlier: readonly MotorcyclePaperState[];
}

/**
 * The papers in force and the papers they replaced: what the papers screen
 * draws as its list and its archive. Every paper is in exactly one of the two.
 */
export function paperBook(
  papers: readonly PaperRecord[],
  today: BusinessDay,
  rules: PaperRules,
): PaperBook {
  return paperBookOf(papers, paperStates(papers, today, rules), today, rules.paperWarningDays);
}

export interface PaperAlert {
  readonly motorcycleId: string;
  readonly number: number;
  readonly kind: PaperKind;
  readonly status: PaperStatus;
  readonly expiresOn: BusinessDay | null;
  readonly paperId: string | null;
}

/**
 * What needs doing about the fleet's papers: every paper of a motorcycle on
 * the road that has run out or is about to — within the window the settings
 * give — and every motorcycle on the road with no paper known of a kind every
 * motorcycle must carry (`FleetSettings.expectedPaperKinds`: insurance unless
 * a manager says otherwise).
 *
 * On the road, not merely owned: a motorcycle waiting at the garage for its
 * registration is not riding uninsured. An unknown expiry on a kind nobody
 * expects — a registration with no term — is not an alert either; an unknown
 * expected one, insurance above all, is, because that is the state the fleet was in when three of its
 * motorcycles were ridden uninsured.
 *
 * Worst first: expired, then unknown, then expiring; within a band by fleet
 * number, so the same motorcycle's papers stand together.
 */
export async function fleetPaperAlerts(today: BusinessDay): Promise<PaperAlert[]> {
  const [rows, rules, standingDown] = await Promise.all([
    prisma.motorcycle.findMany({
      orderBy: { number: "asc" },
      select: { id: true, number: true, papers: true, ...FLEET_DATES },
    }),
    fleetSettings(),
    standDownsOn(today),
  ]);
  const alerts: PaperAlert[] = [];
  // Motorcycles on the road today, the day one leaves included: it may still
  // be ridden that morning, and it rides under the same papers. One declared
  // off the road — at the garage, or grounded for these very papers — is not
  // riding on them, and its alert would ask for what was already done.
  const onTheRoad = rows.filter(
    (motorcycle) =>
      isInService(fleetDatesOf(motorcycle), today) && !standingDown.has(motorcycle.id),
  );
  for (const row of onTheRoad) {
    for (const state of paperStates(row.papers.map(toPaperView), today, rules)) {
      if (!isWorryingPaperState(state.status, state.kind, rules.expectedPaperKinds)) continue;
      alerts.push({
        motorcycleId: row.id,
        number: row.number,
        kind: state.kind,
        status: state.status,
        expiresOn: state.expiresOn,
        paperId: state.paperId,
      });
    }
  }
  return alerts.sort(
    (a, b) =>
      comparePaperAlertSeverity(a, b) ||
      a.number - b.number ||
      (KIND_ORDER.get(a.kind) ?? 0) - (KIND_ORDER.get(b.kind) ?? 0),
  );
}

interface PaperRow {
  id: string;
  motorcycleId: string;
  kind: string;
  label: string | null;
  issuedOn: Date | null;
  expiresOn: Date | null;
  reference: string | null;
  notes: string | null;
}

function toPaperView(row: PaperRow): PaperRecord {
  return {
    id: row.id,
    motorcycleId: row.motorcycleId,
    // Text under a CHECK that lists exactly the domain's kinds.
    kind: row.kind as PaperKind,
    ...paperBodyFromRow(row),
  };
}

const PAPER: MasterData<MotorcyclePaperModel> = {
  table: "motorcycle_papers",
  entityType: "MotorcyclePaper",
  missing: "paper.one",
  find: (tx, id) => tx.motorcyclePaper.findUnique({ where: { id } }),
};
