import {
  FLEET_MANAGER_ROLES,
  FleetStatus,
  shouldRemindPaidThroughEnding,
  shouldRemindTrialEnding,
  utcCalendarDaysUntil,
  type BusinessDay,
} from "@mtm/domain";
import { createTranslator } from "@mtm/platform/i18n";
import { prisma } from "@mtm/database";
import { requireCurrentFleetId } from "../shared/require-fleet";
import { currentBusinessDay } from "../shared/terms";
import { recordAccountNotice, type AccountNoticeKind } from "./account-notices";
import { notifyManagers, settle } from "./delivery";
import type { JobOutcome } from "./job-outcome";

/**
 * Commercial nudges: trial ending, ended, and still closed three and ten days
 * on; the same for a paid period.
 *
 * Silent on every other day — a daily ping about billing stops being read.
 * Links to /billing. Operational reminders stay in `reminders.ts`.
 *
 * Fleet-scoped: the worker enters the fleet before this runs (`forFleet` in
 * `apps/worker`). `findFirst` would be wrong when the actor can see more than
 * one fleet through memberships.
 */
export async function remindBilling(day?: BusinessDay, now?: Date): Promise<JobOutcome> {
  const job = "remind-billing";
  const asOf = day ?? (await currentBusinessDay());
  // The day's midnight UTC stands in for "now" when the worker only hands the
  // slot day: billing reminders are about calendar days, not the hour.
  const asOfInstant = now ?? new Date(`${asOf}T12:00:00.000Z`);
  const fleetId = requireCurrentFleetId();
  const fleet = await prisma.fleet.findUnique({
    where: { id: fleetId },
    select: { status: true, trialEndsAt: true, paidThroughOn: true },
  });
  if (!fleet) {
    return { job, day: asOf, recipients: 0, details: { reason: "no-fleet" } };
  }

  let kind:
    | "trial-ending"
    | "trial-ended"
    | "trial-lapsed"
    | "paid-ending"
    | "paid-ended"
    | "paid-lapsed"
    | null = null;
  let daysLeft = 0;

  if (fleet.status === FleetStatus.TRIAL && fleet.trialEndsAt) {
    if (shouldRemindTrialEnding(fleet.trialEndsAt, asOfInstant)) {
      daysLeft = utcCalendarDaysUntil(fleet.trialEndsAt, asOfInstant);
      kind = daysLeft > 0 ? "trial-ending" : daysLeft === 0 ? "trial-ended" : "trial-lapsed";
    }
  } else if (fleet.status === FleetStatus.ACTIVE && fleet.paidThroughOn) {
    if (shouldRemindPaidThroughEnding(fleet.paidThroughOn, asOfInstant)) {
      daysLeft = utcCalendarDaysUntil(fleet.paidThroughOn, asOfInstant);
      kind = daysLeft > 0 ? "paid-ending" : daysLeft === 0 ? "paid-ended" : "paid-lapsed";
    }
  }

  if (!kind) {
    return { job, day: asOf, recipients: 0, details: { silent: 1 } };
  }

  await postBillingNotices(fleetId, kind, daysLeft, asOf);

  const tally = await notifyManagers(job, asOf, async (locale) => {
    const t = await createTranslator(locale, "notifications");
    switch (kind) {
      case "trial-ending":
        return {
          title: t("trialEndingTitle"),
          body: t("trialEndingBody", { days: daysLeft }),
          url: "/billing",
        };
      case "trial-ended":
        return {
          title: t("trialEndedTitle"),
          body: t("trialEndedBody"),
          url: "/billing",
        };
      case "paid-ending":
        return {
          title: t("paidThroughEndingTitle"),
          body: t("paidThroughEndingBody", { days: daysLeft }),
          url: "/billing",
        };
      case "paid-ended":
        return {
          title: t("paidThroughEndedTitle"),
          body: t("paidThroughEndedBody"),
          url: "/billing",
        };
      case "trial-lapsed":
        return {
          title: t("trialLapsedTitle"),
          body: t("trialLapsedBody", { days: -daysLeft }),
          url: "/billing",
        };
      case "paid-lapsed":
        return {
          title: t("paidThroughLapsedTitle"),
          body: t("paidThroughLapsedBody", { days: -daysLeft }),
          url: "/billing",
        };
    }
  });

  return settle(job, asOf, tally, { kind, daysLeft });
}

const NOTICE_KIND = {
  "trial-ending": "trialEnding",
  "trial-ended": "trialEnded",
  "trial-lapsed": "trialLapsed",
  "paid-ending": "paidEnding",
  "paid-ended": "paidEnded",
  "paid-lapsed": "paidLapsed",
} as const satisfies Record<string, AccountNoticeKind>;

async function postBillingNotices(
  fleetId: string,
  kind: keyof typeof NOTICE_KIND,
  daysLeft: number,
  day: BusinessDay,
): Promise<void> {
  const managers = await prisma.user.findMany({
    where: {
      isActive: true,
      memberships: {
        some: { fleetId, isActive: true, role: { in: [...FLEET_MANAGER_ROLES] } },
      },
    },
    select: { id: true },
  });
  const noticeKind = NOTICE_KIND[kind];
  const days = daysLeft === 0 ? null : Math.abs(daysLeft);
  await Promise.all(
    managers.map((manager) =>
      recordAccountNotice({
        userId: manager.id,
        kind: noticeKind,
        dedupeKey: `billing:${fleetId}:${manager.id}:${noticeKind}:${day}`,
        href: "/billing",
        days,
      }),
    ),
  );
}
