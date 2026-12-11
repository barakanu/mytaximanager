import { type DriverPaperModel, type Prisma, prisma } from "@mtm/database";
import {
  type BusinessDay,
  DRIVER_PAPER_KINDS,
  type DriverPaperKind,
  type FleetSettings,
  type PaperCoverage,
  businessDayToDate,
  paperCoverage,
} from "@mtm/domain";
import { conflict, invalidInput, notFound } from "@mtm/domain/errors";
import type { DriverPaperInput } from "@mtm/domain/validation";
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
import {
  comparePaperAlertSeverity,
  isWorryingPaperState,
  paperBodyFromRow,
  paperBookOf,
  paperFieldsFromInput,
} from "./paper-views";
import { assertRecordsExist } from "./references";
import { closeAnsweredDriverRenewals } from "./renewals";

/**
 * The papers a driver rides under: recorded, corrected with a reason, and
 * read back as what still covers them today.
 *
 * A paper is never deleted. A renewal is a new row, and the row it replaces
 * stays as the record of what covered them until then.
 */

export interface DriverPaperRecord {
  readonly id: string;
  readonly driverId: string;
  readonly kind: DriverPaperKind;
  readonly label: string | null;
  readonly issuedOn: BusinessDay | null;
  readonly expiresOn: BusinessDay | null;
  readonly reference: string | null;
  readonly notes: string | null;
}

export async function listDriverPapers(
  driverId: string,
  limit: number,
): Promise<DriverPaperRecord[]> {
  const rows = await prisma.driverPaper.findMany({
    where: { driverId },
    take: limit,
    orderBy: [{ expiresOn: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
  });
  return rows
    .map(toDriverPaperView)
    .sort((a, b) => DRIVER_PAPER_KINDS.indexOf(a.kind) - DRIVER_PAPER_KINDS.indexOf(b.kind));
}

export type SaveDriverPaperInput = DriverPaperInput & {
  readonly id?: string;
  readonly reason?: string;
};

export async function saveDriverPaper(
  input: SaveDriverPaperInput,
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
      await updateMasterData(
        tx,
        DRIVER_PAPER,
        id,
        { actorId: actor.id, reason },
        async (before) => {
          if (before.driverId !== input.driverId) {
            throw invalidInput("errors.INVALID_INPUT", "A paper stays with its driver");
          }
          await assertDriverWritable(tx, before.driverId);
          return tx.driverPaper.update({ where: { id }, data });
        },
      );
      return { id };
    }

    await assertRecordsExist(tx, { driverId: input.driverId });
    await assertDriverWritable(tx, input.driverId);
    const created = await createMasterData(tx, DRIVER_PAPER, actor.id, () =>
      tx.driverPaper.create({ data: { ...data, driverId: input.driverId } }),
    );
    await closeAnsweredDriverRenewals(tx, created, { actorId: actor.id, now });
    return { id: created.id };
  });
}

export async function restoreDriverPaper({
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

  await prisma.$transaction(async (tx) => {
    const paper = await tx.driverPaper.findUnique({
      where: { id },
      select: { driverId: true },
    });
    if (!paper) throw notFound("paper.one");
    await assertDriverWritable(tx, paper.driverId);
    await updateMasterData(tx, DRIVER_PAPER, id, change, () =>
      tx.driverPaper.update({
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
    );
  });
}

export type DriverPaperState = PaperCoverage<DriverPaperKind>;

export type DriverPaperRules = Pick<FleetSettings, "paperWarningDays" | "expectedDriverPaperKinds">;

export function driverPaperStates(
  papers: readonly DriverPaperRecord[],
  today: BusinessDay,
  rules: DriverPaperRules,
): DriverPaperState[] {
  return paperCoverage(
    papers,
    DRIVER_PAPER_KINDS,
    rules.expectedDriverPaperKinds,
    today,
    rules.paperWarningDays,
  );
}

export interface DriverPaperBook {
  readonly current: readonly DriverPaperState[];
  readonly earlier: readonly DriverPaperState[];
}

export function driverPaperBook(
  papers: readonly DriverPaperRecord[],
  today: BusinessDay,
  rules: DriverPaperRules,
): DriverPaperBook {
  return paperBookOf(
    papers,
    driverPaperStates(papers, today, rules),
    today,
    rules.paperWarningDays,
  );
}

export interface DriverPaperAlert {
  readonly driverId: string;
  readonly name: string;
  readonly kind: DriverPaperKind;
  readonly status: DriverPaperState["status"];
  readonly expiresOn: BusinessDay | null;
  readonly paperId: string | null;
}

/**
 * What needs doing about the drivers' papers: every paper of a driver still
 * with the fleet that has run out or is about to, and every such driver with
 * no paper known of a kind every driver must carry (a licence unless a
 * manager says otherwise). A driver who has left is not riding.
 */
export async function driverPaperAlerts(today: BusinessDay): Promise<DriverPaperAlert[]> {
  const [rows, rules] = await Promise.all([
    prisma.driver.findMany({
      where: { status: "ACTIVE", anonymizedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true, papers: true },
    }),
    fleetSettings(),
  ]);
  const alerts: DriverPaperAlert[] = [];
  for (const row of rows) {
    for (const state of driverPaperStates(row.papers.map(toDriverPaperView), today, rules)) {
      if (!isWorryingPaperState(state.status, state.kind, rules.expectedDriverPaperKinds)) continue;
      alerts.push({
        driverId: row.id,
        name: row.name,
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
      a.name.localeCompare(b.name) ||
      DRIVER_PAPER_KINDS.indexOf(a.kind) - DRIVER_PAPER_KINDS.indexOf(b.kind),
  );
}

interface DriverPaperRow {
  id: string;
  driverId: string;
  kind: string;
  label: string | null;
  issuedOn: Date | null;
  expiresOn: Date | null;
  reference: string | null;
  notes: string | null;
}

function toDriverPaperView(row: DriverPaperRow): DriverPaperRecord {
  return {
    id: row.id,
    driverId: row.driverId,
    kind: row.kind as DriverPaperKind,
    ...paperBodyFromRow(row),
  };
}

const DRIVER_PAPER: MasterData<DriverPaperModel> = {
  table: "driver_papers",
  entityType: "DriverPaper",
  missing: "paper.one",
  find: (tx, id) => tx.driverPaper.findUnique({ where: { id } }),
};

/** A licence without a term, written with the driver who showed it. */
export async function recordUndatedLicence(
  tx: Prisma.TransactionClient,
  driverId: string,
  actorId: string,
): Promise<void> {
  await createMasterData(tx, DRIVER_PAPER, actorId, () =>
    tx.driverPaper.create({ data: { driverId, kind: "LICENCE" } }),
  );
}

/**
 * Clears the licence number, notes and free-text label of a driver's papers
 * when they are anonymised: those are identifiers of the person. The kind and
 * the dates stay, as the fleet's record of what covered them.
 */
export async function eraseDriverPaperIdentifiers(
  tx: Prisma.TransactionClient,
  driverId: string,
): Promise<void> {
  await tx.driverPaper.updateMany({
    where: { driverId, kind: { not: "OTHER" } },
    data: { reference: null, notes: null, label: null },
  });
  // OTHER must keep a label (`driver_papers_other_is_labelled`). The free-text
  // one may have named the person; a hyphen is not an identifier.
  await tx.driverPaper.updateMany({
    where: { driverId, kind: "OTHER" },
    data: { reference: null, notes: null, label: "-" },
  });
}

async function assertDriverWritable(tx: Prisma.TransactionClient, driverId: string): Promise<void> {
  const driver = await tx.driver.findUnique({
    where: { id: driverId },
    select: { anonymizedAt: true },
  });
  if (driver?.anonymizedAt) {
    throw conflict("driver.anonymizedLocked", "An anonymised driver record cannot be rewritten");
  }
}
