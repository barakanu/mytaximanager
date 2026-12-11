import { getTranslations } from "next-intl/server";
import type { Route } from "next";
import { DriverPaperKind, PaperKind, type BusinessDay, type PaperCoverage } from "@mtm/domain";
import {
  driverPaperStates,
  fleetSettings,
  listDriverPapers,
  listPapers,
  paperStates,
} from "@mtm/services";
import { SectionHeader } from "@/components/ui/page";
import { RecordList, RecordRow } from "@/components/ui/record-row";
import { TextLink } from "@/components/ui/text-link";
import { Icon } from "@/components/ui/icon";
import { ExpiryText, PaperStatusBadge } from "@/features/fleet/papers/paper-status";
import { driverPapersHref, papersHref } from "@/lib/routes";
import { MOST_ROWS } from "@/lib/accumulated-pages";
import type { MessageKey } from "@mtm/platform/i18n";

/**
 * What covers one motorcycle or one driver today: one row per kind they hold
 * a paper for, and one for each kind they are expected to whether or not they
 * do. Every row opens the papers screen.
 *
 * Insurance is not a row on the motorcycle, and the licence is not a row on
 * the driver: the glance above this list already says the dates (and, for
 * insurance, the payment), and which of them is missing.
 */
export async function PapersSummary({
  today,
  level = 2,
  ...holder
}: {
  today: BusinessDay;
  level?: 2 | 3;
} & ({ motorcycleId: string } | { driverId: string })) {
  const settings = await fleetSettings();
  if ("driverId" in holder) {
    const papers = await listDriverPapers(holder.driverId, MOST_ROWS);
    return (
      <PapersSummaryList
        today={today}
        level={level}
        states={driverPaperStates(papers, today, settings).filter(
          (state) => state.kind !== DriverPaperKind.LICENCE,
        )}
        href={driverPapersHref(holder.driverId)}
        missingKey="paper.noLicence"
        kindNamespace="driverPaperKind"
        testId="driver-papers"
      />
    );
  }
  const papers = await listPapers(holder.motorcycleId, MOST_ROWS);
  return (
    <PapersSummaryList
      today={today}
      level={level}
      states={paperStates(papers, today, settings).filter(
        (state) => state.kind !== PaperKind.INSURANCE,
      )}
      href={papersHref(holder.motorcycleId)}
      missingKey="paper.noInsurance"
      kindNamespace="paperKind"
      testId="papers"
    />
  );
}

async function PapersSummaryList({
  today,
  level,
  states,
  href,
  missingKey,
  kindNamespace,
  testId,
}: {
  today: BusinessDay;
  level: 2 | 3;
  states: readonly PaperCoverage[];
  href: Route;
  missingKey: "paper.noLicence" | "paper.noInsurance";
  kindNamespace: "driverPaperKind" | "paperKind";
  testId: "driver-papers" | "papers";
}) {
  const t = await getTranslations();
  const missing = t(missingKey);
  return (
    <section className="flex flex-col gap-3" data-testid={`${testId}-summary`}>
      <SectionHeader
        level={level}
        title={t("paper.many")}
        action={
          <TextLink href={href} standalone data-testid={`${testId}-link`}>
            {t("paper.seeAll")}
            <Icon name="chevronRight" size="1.1em" />
          </TextLink>
        }
      />
      {states.length > 0 ? (
        <RecordList label={t("paper.many")}>
          {states.map((state) => (
            <RecordRow
              key={state.paperId ?? state.kind}
              href={href}
              leading={<Icon name="file" size="1.25rem" className="text-ink-faint" />}
              title={state.label ?? t(`${kindNamespace}.${state.kind}` as MessageKey)}
              meta={
                state.paperId ? (
                  <ExpiryText status={state.status} expiresOn={state.expiresOn} today={today} />
                ) : (
                  missing
                )
              }
              badge={
                <PaperStatusBadge status={state.status} expiresOn={state.expiresOn} today={today} />
              }
              testId={`${testId === "driver-papers" ? "driver-paper" : "paper"}-summary-${state.kind}`}
            />
          ))}
        </RecordList>
      ) : null}
    </section>
  );
}
