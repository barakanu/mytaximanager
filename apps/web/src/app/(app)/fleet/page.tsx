import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/session";
import { isArchivedOn, isFleetManager, isInService } from "@mtm/domain";
import {
  currentBusinessDay,
  fleetBillingView,
  listMotorcycles,
  ridersOn,
  salesByMotorcycle,
  type MotorcycleSummary,
} from "@mtm/services";

import { ButtonLink } from "@/components/ui/button";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { RecordList } from "@/components/ui/record-row";
import { PaperDayAlerts } from "@/features/fleet/papers/paper-day-alerts";
import { MotorcycleRow } from "@/features/fleet/motorcycle-row";
import { MOST_ROWS } from "@/lib/accumulated-pages";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("nav");
  return { title: t("fleet") };
}

/**
 * The fleet, one row per motorcycle.
 *
 * A row says what the motorcycle is, who rides it and since when, and opens
 * the page where everything else about it lives — its figures, its papers,
 * its documents, its sale. The cards this replaced carried all of that on the
 * list, four disclosures each, and six motorcycles ran to five screens.
 */
export default async function FleetPage() {
  // Partners read the fleet; only the manager changes it, and only while writing is open.
  const user = await requireUser();
  const billing = await fleetBillingView(user.fleetId);
  const mayWrite = isFleetManager(user.role) && (billing?.mayWrite ?? false);
  const t = await getTranslations();

  const today = await currentBusinessDay();
  const [motorcycles, sales, riders] = await Promise.all([
    listMotorcycles({ limit: MOST_ROWS }, today),
    salesByMotorcycle(MOST_ROWS),
    ridersOn(today),
  ]);

  // On the road is decided as in every report: in service by its dates, and in
  // no stand-down today — a motorcycle at the garage is not asked for its
  // takings, a sold one no longer is. What has become history is folded away
  // below (`isArchivedOn`).
  const inService = motorcycles.filter(
    (motorcycle) => isInService(motorcycle, today) && motorcycle.standDown === null,
  ).length;
  const liveSale = (id: string) => (sales.get(id) ?? []).find((sale) => sale.voidedAt === null);
  const isArchived = (motorcycle: MotorcycleSummary) =>
    isArchivedOn({ ...motorcycle, hasLiveSale: liveSale(motorcycle.id) !== undefined }, today);
  const active = motorcycles.filter((motorcycle) => !isArchived(motorcycle));
  const archive = motorcycles.filter(isArchived);

  return (
    <Page width="medium">
      {/* Titled as the navigation names it: the phone's header, the rail and
          the heading are one string. */}
      <PageHeader
        place="/fleet"
        title={t("nav.fleet")}
        description={t("motorcycle.fleetSummary", {
          total: motorcycles.length,
          active: inService,
        })}
        actions={
          mayWrite && motorcycles.length > 0 ? (
            <ButtonLink
              href="/fleet/new"
              variant="primary"
              icon="plus"
              data-testid="add-motorcycle-link"
            >
              {t("motorcycle.addTitle")}
            </ButtonLink>
          ) : undefined
        }
      />

      {/* Papers that cannot wait — motorcycle and driver in one line, open
          because that is the answer this screen is opened for. */}
      <PaperDayAlerts today={today} defaultOpen canWrite={mayWrite} />

      {/* A partner cannot add a motorcycle, so they are not told to. */}
      {motorcycles.length === 0 ? (
        <EmptyState
          title={t("motorcycle.noneTitle")}
          description={mayWrite ? t("motorcycle.noneHelp") : t("motorcycle.nonePartnerHelp")}
          action={
            mayWrite ? (
              <ButtonLink
                href="/fleet/new"
                variant="primary"
                icon="plus"
                data-testid="add-motorcycle-link"
              >
                {t("motorcycle.noneCta")}
              </ButtonLink>
            ) : undefined
          }
        />
      ) : null}

      {active.length > 0 ? (
        <RecordList label={t("motorcycle.many")} testId="fleet-list">
          {active.map((motorcycle) => (
            <MotorcycleRow
              key={motorcycle.id}
              motorcycle={motorcycle}
              rider={riders.get(motorcycle.id) ?? null}
              sale={liveSale(motorcycle.id) ?? null}
            />
          ))}
        </RecordList>
      ) : null}

      {archive.length > 0 ? (
        <LazyDisclosure
          testId="fleet-archive"
          tone="quiet"
          icon="archive"
          summary={t("motorcycle.archive", { count: archive.length })}
        >
          <RecordList label={t("motorcycle.archive", { count: archive.length })}>
            {archive.map((motorcycle) => (
              <MotorcycleRow
                key={motorcycle.id}
                motorcycle={motorcycle}
                rider={null}
                sale={liveSale(motorcycle.id) ?? null}
                archived
              />
            ))}
          </RecordList>
        </LazyDisclosure>
      ) : null}
    </Page>
  );
}
