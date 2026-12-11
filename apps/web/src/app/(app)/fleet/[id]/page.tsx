import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/session";
import { isFleetManager } from "@mtm/domain";
import { calendarBounds, getMotorcycle, ridersOn } from "@mtm/services";
import { loadRecord } from "@/lib/load-record";
import { firstParam, flagParam, resolveDayParam } from "@/lib/search-params";
import { driverOptionsOn } from "@/lib/fleet-options";
import { editMotorcycleHref } from "@/lib/routes";
import { MOTORCYCLE_STATUS_TONE, PERIOD_TONE } from "@/lib/status-tone";
import { enumLabel } from "@mtm/platform/i18n";

import { Page, PageHeader } from "@/components/ui/page";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { InsuranceGlance } from "@/features/fleet/insurance-glance";
import { PapersSummary } from "@/features/fleet/papers/papers-summary";
import { EntityTasks } from "@/features/tasks/entity-tasks";
import { EntityLogbook } from "@/features/logbook/entity-logbook";
import { Identity, makeAndModel } from "@/features/fleet/motorcycle-identity";
import { Plate } from "@/components/domain/plate";
import { MotorcycleFacts } from "@/features/fleet/motorcycle-facts";
import { MotorcycleRecords } from "@/features/fleet/motorcycle-records";
import { MotorcycleRider } from "@/features/fleet/motorcycle-rider";
import { SaleSection } from "@/features/fleet/sale-section";
import { MotorcycleFiguresCard } from "@/features/fleet/motorcycle-figures";
import { resolvePeriod } from "@/lib/period";
import { StandDownSection } from "@/features/fleet/stand-downs/stand-down-section";

/**
 * Named by its kind, like every record's page: the heading names the record.
 * A title read from the record meant reading it here, whether or not the
 * visitor may see the page, and put its name in the browser's history — a
 * driver's name stayed there after the driver was erased.
 */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("motorcycle");
  return { title: t("one") };
}

/**
 * One motorcycle, on its own page.
 *
 * Everything the fleet's row used to fold away lives here, in the order it is
 * asked for: the facts and the reports about it, who rides it, whether it is
 * off the road, its papers,
 * what it fetched if it was sold, then the documents, the correction form and
 * the history. A partner reads all of it and changes nothing; the forms are
 * the manager's.
 */
export default async function MotorcyclePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const user = await requireUser();
  const isManager = isFleetManager(user.role);
  const { today, start } = await calendarBounds();
  const motorcycle = await loadRecord(id, (motorcycleId) => getMotorcycle(motorcycleId, today));
  const [riders, drivers, query] = await Promise.all([
    ridersOn(today),
    isManager ? driverOptionsOn(today) : Promise.resolve([]),
    searchParams,
  ]);
  // Opened from its own "edit" button: the form is what was asked for.
  const editing = flagParam(query.edit);
  // Its figures answer for the period in the URL, the month by default.
  const period = resolvePeriod(query, today, start);
  const t = await getTranslations();
  const sold = motorcycle.status === "SOLD";

  return (
    <Page width="medium">
      <PageHeader
        back={{
          href: "/fleet",
          screen: t("nav.fleet"),
          testId: "record-back",
        }}
        // No eyebrow: "Moto 3" already says what kind of thing it names.
        // The plate, large, and what the motorcycle is: read across a yard
        // the way the fleet names it. A reader hears "Moto 3".
        title={
          <span className="flex items-center gap-3">
            <Plate number={motorcycle.number} size="lg" />
            <span aria-hidden className="min-w-0">
              {makeAndModel(motorcycle) || t("motorcycle.label", { number: motorcycle.number })}
            </span>
          </span>
        }
        description={<Identity motorcycle={motorcycle} />}
        actions={
          <>
            <Badge tone={MOTORCYCLE_STATUS_TONE[motorcycle.status]}>
              {enumLabel(t, "motorcycleStatus", motorcycle.status)}
            </Badge>
            {motorcycle.standDown ? (
              <Badge tone={PERIOD_TONE} testId="at-garage">
                {t("standDown.badge")}
              </Badge>
            ) : null}
            {isManager ? (
              <ButtonLink
                href={editMotorcycleHref(motorcycle.id)}
                icon="edit"
                aria-label={t("motorcycle.editTitle", { number: motorcycle.number })}
                data-testid="edit-link"
              >
                {/* Icon only on a phone, as on a driver's page. */}
                <span className="hidden sm:inline">{t("motorcycle.edit")}</span>
              </ButtonLink>
            ) : null}
          </>
        }
      />

      <MotorcycleFiguresCard
        motorcycleId={motorcycle.id}
        period={period}
        today={today}
        canManage={isManager}
      />
      <MotorcycleRider
        motorcycle={motorcycle}
        rider={riders.get(motorcycle.id) ?? null}
        drivers={drivers}
        today={today}
        canManage={isManager}
        assignFrom={
          firstParam(query.assignFrom) ? resolveDayParam(query.assignFrom, today, start) : null
        }
      />
      <StandDownSection motorcycle={motorcycle} today={today} canManage={isManager} />

      <InsuranceGlance motorcycleId={motorcycle.id} canManage={isManager} />
      <PapersSummary motorcycleId={motorcycle.id} today={today} />

      <EntityTasks motorcycleId={motorcycle.id} canManage={isManager} />
      <EntityLogbook motorcycleId={motorcycle.id} canManage={isManager} />

      {sold ? (
        <Card data-testid="motorcycle-sale">
          <CardHeader title={t("sale.title")} />
          <CardBody>
            <SaleSection
              motorcycleId={motorcycle.id}
              leftServiceOn={motorcycle.leftServiceOn}
              today={today}
              isManager={isManager}
              sales={motorcycle.sales}
            />
          </CardBody>
        </Card>
      ) : null}

      <MotorcycleFacts motorcycle={motorcycle} canManage={isManager} />

      <MotorcycleRecords
        motorcycle={motorcycle}
        today={today}
        canManage={isManager}
        editing={editing}
      />
    </Page>
  );
}
