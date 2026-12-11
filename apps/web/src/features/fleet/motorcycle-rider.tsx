import type { ReactNode } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import type { BusinessDay } from "@mtm/domain";
import type { MotorcycleRecord, Rider } from "@mtm/services";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { TextLink } from "@/components/ui/text-link";
import { Disclosure } from "@/components/ui/disclosure";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { RecordList, RecordRow } from "@/components/ui/record-row";
import { AssignmentForm } from "@/features/fleet/assignment-form";
import type { DriverOption } from "@/lib/fleet-options";
import { formatDay } from "@/lib/day";
import { driverName } from "@/lib/names";
import { driverHref } from "@/lib/routes";

/**
 * Who rides a motorcycle today, the way to hand it to someone else — the
 * manager's, and not for a motorcycle that was sold — and who rode it before.
 */
export async function MotorcycleRider({
  motorcycle,
  rider,
  drivers,
  today,
  canManage,
  assignFrom = null,
}: {
  motorcycle: MotorcycleRecord;
  rider: Rider | null;
  /** Who may take it, each named with the motorcycle they already ride. */
  drivers: readonly DriverOption[];
  today: BusinessDay;
  canManage: boolean;
  /**
   * Opened from a day with nobody on duty ("Affecter un chauffeur"): the form
   * stands open, dated from that day.
   */
  assignFrom?: BusinessDay | null;
}) {
  const t = await getTranslations();
  const format = await getFormatter();
  const sold = motorcycle.status === "SOLD";
  const pastRides = motorcycle.assignments.filter((item) => item.endsOn !== null);

  return (
    <Card id="rider" className="scroll-mt-20" data-testid="motorcycle-rider">
      <CardHeader title={t("driver.one")} />
      <CardBody className="flex flex-col gap-4">
        <p
          className="text-ink flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"
          data-testid="rider"
        >
          <Icon name="drivers" size="1.05em" className="text-ink-faint" />
          {rider ? (
            <>
              <TextLink href={driverHref(rider.driverId)} className="font-medium">
                {driverName(rider.driverName, t)}
              </TextLink>
              <span className="text-ink-faint text-xs">
                {t("driver.assignedSince", { date: formatDay(format, rider.since) })}
              </span>
            </>
          ) : (
            <span className="text-ink-faint">{t("motorcycle.noRider")}</span>
          )}
        </p>

        {canManage && !sold ? (
          <RiderDisclosure
            open={assignFrom !== null}
            summary={rider ? t("driver.replace") : t("motorcycle.assignRider")}
            testId={`rider-disclosure-${motorcycle.number}`}
          >
            <AssignmentForm
              today={today}
              from={assignFrom ?? today}
              motorcycles={[]}
              drivers={drivers}
              motorcycle={{
                id: motorcycle.id,
                number: motorcycle.number,
                rider: rider ? rider.driverName : null,
                riderId: rider ? rider.driverId : null,
              }}
              testId={`assign-motorcycle-${motorcycle.number}`}
            />
          </RiderDisclosure>
        ) : null}

        {pastRides.length > 0 ? (
          <LazyDisclosure
            tone="quiet"
            icon="calendar"
            summary={t("driver.assignmentHistory")}
            testId="rider-history"
          >
            <RiderHistory rides={pastRides} />
          </LazyDisclosure>
        ) : null}
      </CardBody>
    </Card>
  );
}

/** The handover form, folded away unless the page was opened to give a rider. */
function RiderDisclosure({
  open,
  summary,
  testId,
  children,
}: {
  open: boolean;
  summary: string;
  testId: string;
  children: ReactNode;
}) {
  return open ? (
    <div data-testid={testId}>
      <Disclosure tone="quiet" icon="drivers" summary={summary} defaultOpen>
        {children}
      </Disclosure>
    </div>
  ) : (
    <LazyDisclosure tone="quiet" icon="drivers" summary={summary} testId={testId}>
      {children}
    </LazyDisclosure>
  );
}

/** Who rode it before, most recent first, each a way to that driver's page. */
async function RiderHistory({ rides }: { rides: MotorcycleRecord["assignments"] }) {
  const t = await getTranslations();
  const format = await getFormatter();
  return (
    <RecordList label={t("driver.assignmentHistory")}>
      {rides.map((ride) => (
        <RecordRow
          key={ride.id}
          href={driverHref(ride.driverId)}
          title={driverName(ride.driverName, t)}
          meta={t("motorcycle.riderPeriod", {
            from: formatDay(format, ride.startsOn),
            to: formatDay(format, ride.endsOn!),
          })}
        />
      ))}
    </RecordList>
  );
}
