import { type Prisma, isUniqueViolation, prisma } from "@mtm/database";
import {
  type BusinessDay,
  type DriverPaperKind,
  type PaperKind,
  currentPapers,
  dateToBusinessDay,
  isInService,
  paperStatus,
} from "@mtm/domain";
import { DEFAULT_LOCALE, createTranslator } from "@mtm/platform/i18n";
import { systemReason } from "../audit/events";
import { fleetSettings } from "../shared/fleet-settings";
import { FLEET_DATES, fleetDatesOf } from "./motorcycles";
import { openAutomaticTask } from "./follow-up-tasks";
import { closeTasksOf } from "./tasks";

/**
 * The follow-up time brings to a paper: a motorcycle's insurance or a
 * driver's licence entering its warning window opens a task to renew it, and
 * recording the renewal closes that task.
 *
 * The worker's, not a person's: the task names
 * no author and says it was opened automatically. It names its paper, once —
 * the unique indexes on `tasks.paperId` and `tasks.driverPaperId` are what
 * make a second run of the job, or two at once, find the task the first one
 * opened.
 */

/** The motorcycle paper whose lapse would put it on the road uninsured. */
const RENEWED: PaperKind = "INSURANCE";
/** The driver paper whose lapse would put a rider on the road without a permit. */
const RENEWED_LICENCE: DriverPaperKind = "LICENCE";

/**
 * Opens a renewal task for every motorcycle on the road on `today` whose
 * insurance in force is inside its warning window (`paperWarningDays`, the
 * same the papers alert reads) or already past it, and for every driver still
 * with the fleet whose licence in force is the same way, due on the day the
 * paper runs out, once per paper. A paper with no term has no day to renew by
 * and gets no task: it is on the papers alert as unknown.
 *
 * The title is written in the application's default language: it is stored
 * text, like a title a manager types, and editable like one.
 *
 * Answers how many tasks it opened; run twice, the second run opens none.
 */
export async function openRenewalTasks(today: BusinessDay): Promise<number> {
  const [rows, drivers, { paperWarningDays }] = await Promise.all([
    prisma.motorcycle.findMany({
      orderBy: { number: "asc" },
      select: {
        id: true,
        number: true,
        ...FLEET_DATES,
        papers: { where: { kind: RENEWED }, select: { id: true, kind: true, expiresOn: true } },
      },
    }),
    prisma.driver.findMany({
      where: { status: { not: "LEFT" }, anonymizedAt: null },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        papers: {
          where: { kind: RENEWED_LICENCE },
          select: { id: true, kind: true, expiresOn: true },
        },
      },
    }),
    fleetSettings(),
  ]);
  const t = await createTranslator(DEFAULT_LOCALE, "task");
  let opened = 0;
  for (const row of rows.filter((motorcycle) => isInService(fleetDatesOf(motorcycle), today))) {
    const papers = row.papers.map((paper) => ({
      id: paper.id,
      kind: paper.kind as PaperKind,
      expiresOn: paper.expiresOn ? dateToBusinessDay(paper.expiresOn) : null,
    }));
    const paper = currentPapers(papers).get(RENEWED);
    if (!paper?.expiresOn) continue;
    const status = paperStatus(paper.expiresOn, today, paperWarningDays);
    if (status !== "EXPIRING" && status !== "EXPIRED") continue;
    const title = t("renewInsuranceTitle", { number: row.number });
    if (
      await openOnce({ title, motorcycleId: row.id, paperId: paper.id, dueOn: paper.expiresOn })
    ) {
      opened += 1;
    }
  }
  for (const row of drivers) {
    const papers = row.papers.map((paper) => ({
      id: paper.id,
      kind: paper.kind as DriverPaperKind,
      expiresOn: paper.expiresOn ? dateToBusinessDay(paper.expiresOn) : null,
    }));
    const paper = currentPapers(papers).get(RENEWED_LICENCE);
    if (!paper?.expiresOn) continue;
    const status = paperStatus(paper.expiresOn, today, paperWarningDays);
    if (status !== "EXPIRING" && status !== "EXPIRED") continue;
    const title = t("renewLicenceTitle", { name: row.name });
    if (
      await openOnce({
        title,
        driverId: row.id,
        driverPaperId: paper.id,
        dueOn: paper.expiresOn,
      })
    ) {
      opened += 1;
    }
  }
  return opened;
}

type AutomaticTask = Parameters<typeof openAutomaticTask>[1];

/** Opens the renewal task of one paper unless it already has one: whether it did. */
async function openOnce(input: AutomaticTask): Promise<boolean> {
  const unique = uniqueOf(input);
  if (!unique) return false;
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.task.findUnique({
        where: unique.where,
        select: { id: true },
      });
      if (existing) return false;
      await openAutomaticTask(tx, input);
      return true;
    });
  } catch (error) {
    // Another run opened it between the read and the write.
    if (isUniqueViolation(error, unique.column)) return false;
    throw error;
  }
}

function uniqueOf(input: AutomaticTask): {
  readonly where: Prisma.TaskWhereUniqueInput;
  readonly column: string;
} | null {
  if (input.paperId) return { where: { paperId: input.paperId }, column: "paperId" };
  if (input.driverPaperId) {
    return { where: { driverPaperId: input.driverPaperId }, column: "driverPaperId" };
  }
  return null;
}

/**
 * Closes, in the caller's transaction, the renewal tasks a new paper answers:
 * those opened for an earlier paper of its motorcycle and kind that no longer
 * speaks for the kind now that this one is recorded. A paper typed in for the
 * record, older than the one in force, renews nothing and closes nothing.
 * Marked done by the person who recorded the paper, with the application's
 * reason on the trail.
 */
export async function closeAnsweredRenewals(
  tx: Prisma.TransactionClient,
  paper: { readonly id: string; readonly motorcycleId: string; readonly kind: string },
  change: { readonly actorId: string; readonly now: Date },
): Promise<void> {
  const papers = await tx.motorcyclePaper.findMany({
    where: { motorcycleId: paper.motorcycleId, kind: paper.kind },
    select: { id: true, kind: true, expiresOn: true },
  });
  const current = currentPapers(
    papers.map((row) => ({
      id: row.id,
      kind: row.kind as PaperKind,
      expiresOn: row.expiresOn ? dateToBusinessDay(row.expiresOn) : null,
    })),
  ).get(paper.kind as PaperKind);
  if (current?.id !== paper.id) return;

  const answered = await tx.task.findMany({
    where: {
      status: "OPEN",
      paperId: { in: papers.filter((row) => row.id !== paper.id).map((row) => row.id) },
    },
    select: { id: true },
  });
  await closeTasksOf(
    tx,
    { motorcycleId: paper.motorcycleId },
    answered.map((task) => task.id),
    { actorId: change.actorId, reason: systemReason("paperRenewed"), now: change.now },
  );
}

/**
 * Closes, in the caller's transaction, the renewal tasks a new driver paper
 * answers: those opened for an earlier paper of its driver and kind that no
 * longer speaks for the kind now that this one is recorded.
 */
export async function closeAnsweredDriverRenewals(
  tx: Prisma.TransactionClient,
  paper: { readonly id: string; readonly driverId: string; readonly kind: string },
  change: { readonly actorId: string; readonly now: Date },
): Promise<void> {
  const papers = await tx.driverPaper.findMany({
    where: { driverId: paper.driverId, kind: paper.kind },
    select: { id: true, kind: true, expiresOn: true },
  });
  const current = currentPapers(
    papers.map((row) => ({
      id: row.id,
      kind: row.kind as DriverPaperKind,
      expiresOn: row.expiresOn ? dateToBusinessDay(row.expiresOn) : null,
    })),
  ).get(paper.kind as DriverPaperKind);
  if (current?.id !== paper.id) return;

  const answered = await tx.task.findMany({
    where: {
      status: "OPEN",
      driverPaperId: { in: papers.filter((row) => row.id !== paper.id).map((row) => row.id) },
    },
    select: { id: true },
  });
  await closeTasksOf(
    tx,
    { driverId: paper.driverId },
    answered.map((task) => task.id),
    { actorId: change.actorId, reason: systemReason("paperRenewed"), now: change.now },
  );
}
