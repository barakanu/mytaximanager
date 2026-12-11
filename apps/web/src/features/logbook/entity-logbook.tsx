import { getTranslations } from "next-intl/server";
import { listLogEntries } from "@mtm/services";
import { LogEntryList } from "@/features/logbook/log-entry-list";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState, SectionHeader } from "@/components/ui/page";
import { TextLink } from "@/components/ui/text-link";
import { hrefWith } from "@/lib/routes";

/**
 * The logbook of one motorcycle or one driver, for their page.
 *
 * The latest notes, newest first, and the two ways on: a new note with the
 * subject already filled in, and the whole logbook narrowed to it. Rendered
 * on the server, like the page it sits in; the page decides who may write.
 *
 * Nothing at all for a reader with no notes to read and no way to add one:
 * an empty section with a heading is furniture on a partner's screen.
 */
export async function EntityLogbook({
  motorcycleId,
  driverId,
  canManage,
  limit = 5,
}: {
  motorcycleId?: string;
  driverId?: string;
  /** Whether the reader may write a note: the page's own role check. */
  canManage: boolean;
  limit?: number;
}) {
  const t = await getTranslations("logbook");
  const subject = {
    ...(motorcycleId ? { motorcycleId } : {}),
    ...(driverId ? { driverId } : {}),
  };
  // One more than shown: whether there is more to see is a fact, not a guess.
  const entries = await listLogEntries({ ...subject, limit: limit + 1 });
  const shown = entries.slice(0, limit);
  const query = { motorcycle: motorcycleId, driver: driverId };

  if (shown.length === 0 && !canManage) return null;

  return (
    <section className="flex flex-col gap-3" data-testid="entity-logbook">
      <SectionHeader
        title={t("title")}
        action={
          canManage ? (
            <ButtonLink
              href={hrefWith("/logbook/new", query)}
              variant="secondary"
              size="sm"
              icon="plus"
              data-testid="entity-logbook-new"
            >
              {t("newTitle")}
            </ButtonLink>
          ) : undefined
        }
      />
      {shown.length === 0 ? (
        <EmptyState compact title={t("none")} />
      ) : (
        <>
          <LogEntryList entries={shown} withSubjects={false} />
          <TextLink href={hrefWith("/logbook", query)} standalone>
            {t("all")}
          </TextLink>
        </>
      )}
    </section>
  );
}
