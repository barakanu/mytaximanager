import { readFile } from "node:fs/promises";
import { prisma } from "@mtm/database";
import { conflict } from "@mtm/domain/errors";
import { sendPlatformMail } from "../notifications/platform-mail";
import { asOperator } from "./operators";

/**
 * The platform's state as the console shows it, read-only: the database and
 * its migrations, the accounts and fleets it holds, when each scheduled job
 * last ran, and the last backup that succeeded.
 *
 * The database half comes from a definer function (`platform_status`) that
 * refuses anyone but an operator. The backup half is the heartbeat the backup
 * service writes after each successful run into a volume the application
 * mounts read-only at `/backup-status`; without one — a checkout, a test —
 * the console says it does not know.
 */

interface PlatformJob {
  readonly jobName: string;
  readonly lastSucceededAt: Date | null;
  readonly lastFailedAt: Date | null;
  /** Fleets, or the platform itself, for which this job is failing right now. */
  readonly failing: number;
}

export interface BackupHeartbeat {
  readonly at: Date;
  readonly dump: string;
  readonly objects: number;
  readonly bytes: number | null;
}

export interface PlatformStatus {
  readonly databaseBytes: number;
  readonly migrationsApplied: number;
  readonly lastMigration: string | null;
  readonly lastMigrationAt: Date | null;
  /** Started and never finished nor rolled back: the next deploy stops on it. */
  readonly migrationsUnfinished: number;
  readonly fleets: number;
  readonly accounts: number;
  readonly activeAccounts: number;
  readonly openSessions: number;
  readonly jobs: readonly PlatformJob[];
  readonly backup: BackupHeartbeat | null;
}

/** Where the backup service's status volume is mounted (docker-compose.yml). */
const BACKUP_STATUS_FILE = "/backup-status/last-success";

const count = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;

/** The heartbeat's fields, when the file holds them; null for anything else. */
function heartbeatOf(json: unknown): BackupHeartbeat | null {
  if (typeof json !== "object" || json === null) return null;
  const { at, dump, objects, bytes } = json as Record<string, unknown>;
  if (typeof at !== "string" || typeof dump !== "string" || !count(objects)) return null;
  const when = new Date(at);
  if (Number.isNaN(when.getTime())) return null;
  return { at: when, dump, objects, bytes: count(bytes) ? bytes : null };
}

/** The last successful backup the backup service recorded, or null when none can be read. */
export async function lastBackup(
  file: string = BACKUP_STATUS_FILE,
): Promise<BackupHeartbeat | null> {
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch {
    return null;
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  return heartbeatOf(json);
}

interface StatusRow extends Omit<PlatformStatus, "databaseBytes" | "jobs" | "backup"> {
  readonly databaseBytes: bigint;
  readonly jobs: readonly {
    readonly jobName: string;
    readonly lastSucceededAt: string | null;
    readonly lastFailedAt: string | null;
    readonly failing: number;
  }[];
}

const instant = (value: string | null): Date | null => (value ? new Date(value) : null);

export async function platformStatus(operatorId: string): Promise<PlatformStatus> {
  const [row] = await asOperator(
    operatorId,
    (tx) => tx.$queryRaw<StatusRow[]>`SELECT * FROM platform_status()`,
  );
  if (!row) throw new Error("platform_status() returned no row");
  return {
    ...row,
    databaseBytes: Number(row.databaseBytes),
    jobs: row.jobs.map((job) => ({
      jobName: job.jobName,
      lastSucceededAt: instant(job.lastSucceededAt),
      lastFailedAt: instant(job.lastFailedAt),
      failing: job.failing,
    })),
    backup: await lastBackup(),
  };
}

/**
 * Mails the operator a short message, to see the relay deliver. Answers
 * whether the relay took it and where it went.
 */
export async function sendOperatorTestMail(
  operatorId: string,
): Promise<{ readonly sent: boolean; readonly email: string }> {
  const operator = await asOperator(operatorId, () =>
    prisma.user.findUniqueOrThrow({
      where: { id: operatorId },
      select: { email: true, name: true, locale: true },
    }),
  );
  if (!operator.email) {
    throw conflict("admin.testMailNoEmail", "This operator account has no address");
  }
  const sent = await sendPlatformMail("operatorTest", operator.email, operator.locale, {
    name: operator.name,
  });
  return { sent, email: operator.email };
}
