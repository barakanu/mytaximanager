import { prisma } from "@mtm/database";
import { FLEET_MANAGER_ROLES, businessDayToDate, type BusinessDay } from "@mtm/domain";
import { errorName } from "@mtm/domain/errors";
import { DATE_TIME_FORMATS, toSupportedLocale, type Locale } from "@mtm/platform/i18n";
import { log } from "@mtm/platform/observability";
import { requireCurrentFleetId } from "../shared/require-fleet";
import { isEmailConfigured, sendEmail } from "./email";
import { DeliveryIncompleteError, type JobOutcome } from "./job-outcome";
import { pushToUser } from "./push";

/**
 * How a scheduled message reaches people, and how a job knows it did.
 *
 * A job that could not reach someone it should have reached fails, with
 * `DeliveryIncompleteError`, so the scheduler retries it instead of recording
 * the day as done. Whoever was reached is written to `notification_deliveries`
 * first, and a retry skips them: the fourth partner gets the digest, and the
 * other three do not get it twice.
 *
 * Every message is composed through the message catalogue in the recipient's
 * own language, exactly like the screens — via `@mtm/platform/i18n`, not `next-intl`,
 * so the worker stays free of the Next.js runtime.
 */

type Channel = "PUSH" | "EMAIL";

interface DeliveryTally {
  /** Reached by this run. */
  delivered: number;
  /** Reached by an earlier attempt for the same day. */
  alreadyDelivered: number;
  /** Tried, and every channel refused. Makes the job fail. */
  failed: number;
  /**
   * Nothing to try: no device registered and no mailbox, or no mail server.
   * Not a failure — retrying cannot change it — but reported, because a manager
   * nobody can reach is worth knowing about.
   */
  unreachable: number;
}

export function emptyTally(): DeliveryTally {
  return { delivered: 0, alreadyDelivered: 0, failed: 0, unreachable: 0 };
}

/** Who a job has already reached for that day. */
export async function alreadyReached(job: string, forDay: BusinessDay): Promise<Set<string>> {
  const rows = await prisma.notificationDelivery.findMany({
    where: { jobName: job, forDay: businessDayToDate(forDay) },
    select: { userId: true },
  });
  return new Set(rows.map((row) => row.userId));
}

/**
 * Remembers a delivery. A failure to remember is logged, not thrown: the
 * message is already out, and failing the job for it would send it again.
 */
export async function rememberDelivery(
  job: string,
  forDay: BusinessDay,
  userId: string,
  channel: Channel,
): Promise<void> {
  try {
    await prisma.notificationDelivery.createMany({
      data: [{ jobName: job, forDay: businessDayToDate(forDay), userId, channel }],
      skipDuplicates: true,
    });
  } catch (error) {
    log("error", `${job}.delivery.unrecorded`, { error: errorName(error) });
  }
}

/** Succeeds with the outcome, or throws it when anyone was left out. */
export function settle(
  job: string,
  day: BusinessDay,
  tally: DeliveryTally,
  details: Record<string, number | string>,
): JobOutcome {
  const reached = tally.delivered + tally.alreadyDelivered;
  const outcome: JobOutcome = {
    job,
    day,
    recipients: tally.delivered,
    details: {
      ...details,
      alreadyDelivered: tally.alreadyDelivered,
      failed: tally.failed,
      unreachable: tally.unreachable,
      delivery: tally.failed === 0 ? "complete" : reached > 0 ? "partial" : "none",
    },
  };
  if (tally.failed > 0) throw new DeliveryIncompleteError(outcome);
  return outcome;
}

interface ManagerMessage {
  readonly title: string;
  readonly body: string;
  readonly url: string;
}

/**
 * Sends one message to every active manager, push first, email as fallback.
 *
 * Push is preferred; when a manager has no working subscription (or VAPID is
 * unset) and SMTP is configured, the same copy goes out by email, so a missing
 * VAPID key does not silence the evening nudge entirely. Each manager gets
 * their own email: nobody's address is shown to anyone else.
 *
 * The message is composed once per language, on first need.
 */
export async function notifyManagers(
  job: string,
  day: BusinessDay,
  compose: (locale: Locale) => Promise<ManagerMessage>,
  fleetId: string = requireCurrentFleetId(),
): Promise<DeliveryTally> {
  const [managers, reached] = await Promise.all([
    prisma.user.findMany({
      where: {
        isActive: true,
        memberships: {
          some: {
            fleetId,
            isActive: true,
            role: { in: [...FLEET_MANAGER_ROLES] },
          },
        },
      },
      select: { id: true, locale: true, email: true },
      orderBy: { createdAt: "asc" },
    }),
    alreadyReached(job, day),
  ]);

  const emailReady = isEmailConfigured();
  const composed = new Map<Locale, ManagerMessage>();
  const tally = emptyTally();

  for (const manager of managers) {
    if (reached.has(manager.id)) {
      tally.alreadyDelivered += 1;
      continue;
    }

    const locale = toSupportedLocale(manager.locale);
    let message = composed.get(locale);
    if (!message) {
      message = await compose(locale);
      composed.set(locale, message);
    }

    let channel: Channel = "PUSH";
    try {
      const push = await pushToUser(manager.id, message);
      if (push.sent > 0) {
        await rememberDelivery(job, day, manager.id, "PUSH");
        tally.delivered += 1;
        continue;
      }
      if (emailReady && manager.email) {
        channel = "EMAIL";
        const email = await sendEmail({
          to: [manager.email],
          subject: message.title,
          text: message.body,
        });
        if (email.sent) {
          await rememberDelivery(job, day, manager.id, "EMAIL");
          tally.delivered += 1;
          continue;
        }
      }
      if (push.failed > 0) {
        tally.failed += 1;
        log("error", `${job}.recipient.failed`, { channel, error: "PushNotDelivered" });
      } else {
        tally.unreachable += 1;
      }
    } catch (error) {
      tally.failed += 1;
      log("error", `${job}.recipient.failed`, { channel, error: errorName(error) });
    }
  }

  return tally;
}

/** A business day as a reader says it: "lundi 14 septembre". */
export function spokenDay(day: BusinessDay, locale: Locale, withYear = false): string {
  return new Intl.DateTimeFormat(
    locale,
    withYear ? DATE_TIME_FORMATS.dayFull : DATE_TIME_FORMATS.dayFullNoYear,
  ).format(businessDayToDate(day));
}

/**
 * How long a delivery is remembered. Far longer than any job may run late —
 * the digest, the latest, gives up after three days — so a retry never finds
 * its record already gone.
 */
const DELIVERY_RETENTION_DAYS = 35;

/** Forgets deliveries no retry can ask about any more. */
export async function purgeOldNotificationDeliveries(now: Date = new Date()): Promise<number> {
  const { count } = await prisma.notificationDelivery.deleteMany({
    where: { deliveredAt: { lt: new Date(now.getTime() - DELIVERY_RETENTION_DAYS * 86_400_000) } },
  });
  return count;
}
