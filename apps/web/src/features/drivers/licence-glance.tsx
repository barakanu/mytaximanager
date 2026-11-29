import { getTranslations } from "next-intl/server";
import { currentPapers } from "@mtm/domain";
import { listDriverPapers } from "@mtm/services";
import { TextLink } from "@/components/ui/text-link";
import { SectionHeader } from "@/components/ui/page";
import { MOST_ROWS } from "@/lib/accumulated-pages";
import { driverPapersHref, newDriverPaperHref } from "@/lib/routes";
import { paperDateGaps } from "@/features/fleet/papers/paper-date-gaps";
import { PaperDatesReading } from "@/features/fleet/papers/paper-dates-reading";

/**
 * One driver's licence, dates together.
 *
 * The paper stays its own record. This is the reading that says which of the
 * start or the end is still missing, with the form that records that one
 * thing. Payment is not part of a licence: the dates are.
 */
export async function LicenceGlance({
  driverId,
  canManage,
}: {
  driverId: string;
  canManage: boolean;
}) {
  const [t, papers] = await Promise.all([getTranslations(), listDriverPapers(driverId, MOST_ROWS)]);
  const paper = currentPapers(papers).get("LICENCE") ?? null;
  const gaps = paperDateGaps(
    paper ? { issuedOn: paper.issuedOn, expiresOn: paper.expiresOn } : null,
  );
  const datesHref =
    paper === null ? newDriverPaperHref(driverId, "LICENCE") : driverPapersHref(driverId);

  return (
    <section className="flex flex-col gap-3" data-testid="licence-glance">
      <SectionHeader level={2} title={t("paper.licenceGlance")} />
      <ul className="text-ink flex flex-col gap-1 text-sm">
        <PaperDatesReading
          issuedOn={paper?.issuedOn ?? null}
          expiresOn={paper?.expiresOn ?? null}
          gaps={gaps}
          testId="licence"
        />
      </ul>
      {canManage && gaps.length > 0 ? (
        <TextLink href={datesHref} standalone data-testid="licence-record-dates">
          {t("paper.recordDates")}
        </TextLink>
      ) : null}
    </section>
  );
}
