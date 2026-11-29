import { getTranslations } from "next-intl/server";
import type { BusinessDay } from "@mtm/domain";
import { listLogEntries } from "@mtm/services";
import { LogEntryList } from "@/features/logbook/log-entry-list";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState, SectionHeader } from "@/components/ui/page";
import { hrefWith } from "@/lib/routes";

/** More notes than one day gets; past it the logbook itself is the place to read. */
const MOST_NOTES_FOR_A_DAY = 20;

/**
 * The notes of one day, for the day's screen.
 *
 * What happened beside what was earned: the accident that explains a short
 * day sits under the day's figures, where whoever reads the figures reads it.
 * Nothing for a reader with nothing to read and no way to write; the manager
 * always has the way in, because the day is when a note is written.
 */
export async function DayLogbook({
  day,
  canManage,
}: {
  day: BusinessDay;
  /** Whether the reader may write a note: the page's own role check. */
  canManage: boolean;
}) {
  const t = await getTranslations("logbook");
  const entries = await listLogEntries({ day, limit: MOST_NOTES_FOR_A_DAY });

  if (entries.length === 0 && !canManage) return null;

  return (
    <section className="flex flex-col gap-3" data-testid="day-logbook">
      <SectionHeader
        title={t("title")}
        action={
          canManage ? (
            <ButtonLink
              href={hrefWith("/logbook/new", { day })}
              variant="secondary"
              size="sm"
              icon="plus"
              data-testid="day-logbook-new"
            >
              {t("addForDay")}
            </ButtonLink>
          ) : undefined
        }
      />
      {entries.length === 0 ? (
        <EmptyState compact title={t("none")} />
      ) : (
        <LogEntryList entries={entries} />
      )}
    </section>
  );
}
