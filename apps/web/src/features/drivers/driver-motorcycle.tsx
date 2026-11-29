import { getFormatter, getTranslations } from "next-intl/server";
import type { BusinessDay } from "@mtm/domain";
import type { DriverRecord } from "@mtm/services";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { TextLink } from "@/components/ui/text-link";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { AssignmentForm } from "@/features/fleet/assignment-form";
import { EntityChangeHistory } from "@/features/audit/entity-change-history";
import type { MotorcycleOption } from "@/lib/fleet-options";
import { formatDay } from "@/lib/day";
import { motorcycleHref } from "@/lib/routes";
import { EndAssignmentForm } from "./end-assignment-form";

/**
 * The motorcycle a driver rides today and the ones they rode before, with —
 * for the manager, on a record still open — the ways to put them on another,
 * take them off this one, or correct the day a past ride ended.
 */
export async function DriverMotorcycle({
  driver,
  motorcycles,
  today,
  editable,
}: {
  driver: DriverRecord;
  /** What they may take, each named with today's rider. */
  motorcycles: readonly MotorcycleOption[];
  today: BusinessDay;
  /** The manager, on a record that is not anonymised. */
  editable: boolean;
}) {
  const t = await getTranslations();
  const format = await getFormatter();
  const assignment = driver.currentAssignment;
  const pastRides = driver.assignments.filter((item) => item.endsOn !== null);

  return (
    <Card data-testid="driver-motorcycle">
      <CardHeader title={t("motorcycle.one")} />
      <CardBody className="flex flex-col gap-4">
        <p
          className="text-ink flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"
          data-testid="assignment"
        >
          <Icon name="fleet" size="1.05em" className="text-ink-faint" />
          {assignment ? (
            <>
              <TextLink href={motorcycleHref(assignment.motorcycleId)} className="font-medium">
                {t("motorcycle.label", { number: assignment.motorcycleNumber })}
              </TextLink>
              <span className="text-ink-faint text-xs">
                {t("driver.assignedSince", { date: formatDay(format, assignment.since) })}
              </span>
            </>
          ) : (
            <span className="text-ink-faint">{t("driver.unassigned")}</span>
          )}
        </p>

        {editable && driver.status !== "LEFT" ? (
          <LazyDisclosure
            tone="quiet"
            icon="fleet"
            summary={t("driver.assignTo")}
            testId="assign-disclosure"
          >
            <AssignmentForm
              today={today}
              motorcycles={motorcycles}
              drivers={[]}
              driver={{
                id: driver.id,
                name: driver.name,
                motorcycleNumber: assignment?.motorcycleNumber ?? null,
              }}
            />
          </LazyDisclosure>
        ) : null}

        {editable && assignment ? (
          <>
            <EndAssignmentForm
              assignmentId={assignment.id}
              today={today}
              startsOn={assignment.since}
            />
            <EntityChangeHistory
              entityType="Assignment"
              entityId={assignment.id}
              canRevert={editable}
            />
          </>
        ) : null}

        {pastRides.length > 0 ? (
          <LazyDisclosure
            tone="quiet"
            icon="calendar"
            summary={t("driver.assignmentHistory")}
            testId="assignment-history"
          >
            <RideHistory rides={pastRides} today={today} correctable={editable} />
          </LazyDisclosure>
        ) : null}
      </CardBody>
    </Card>
  );
}

/** The motorcycles ridden and stopped, most recent first, each end correctable. */
async function RideHistory({
  rides,
  today,
  correctable,
}: {
  rides: DriverRecord["assignments"];
  today: BusinessDay;
  correctable: boolean;
}) {
  const t = await getTranslations();
  const format = await getFormatter();
  return (
    <ul className="flex flex-col gap-3">
      {rides.map((ride) => (
        <li key={ride.id} className="flex flex-col gap-1">
          <TextLink href={motorcycleHref(ride.motorcycleId)} standalone className="tabular-nums">
            {t("driver.assignmentPeriod", {
              number: ride.motorcycleNumber,
              from: formatDay(format, ride.startsOn),
              to: formatDay(format, ride.endsOn!),
            })}
          </TextLink>
          {correctable ? (
            <>
              <EndAssignmentForm
                assignmentId={ride.id}
                today={today}
                startsOn={ride.startsOn}
                endsOn={ride.endsOn}
              />
              <EntityChangeHistory
                entityType="Assignment"
                entityId={ride.id}
                canRevert={correctable}
              />
            </>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
