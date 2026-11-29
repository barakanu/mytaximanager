import { Fragment } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import type { LogEntryKind } from "@mtm/domain";
import { logEntryTitle } from "./log-entry-title";
import { enumLabel } from "@mtm/platform/i18n";
import type { LogEntryView } from "@mtm/services";
import { Badge } from "@/components/ui/badge";
import { RecordList, RecordRow } from "@/components/ui/record-row";
import { joinParts } from "@/components/domain/row-parts";
import { driverName } from "@/lib/names";
import { logEntryHref } from "@/lib/routes";
import { NewRowsItem } from "@/components/ui/load-more";
import { formatDay } from "@/lib/day";

/**
 * Notes as rows, each opening the note's own page.
 *
 * One list for the logbook screen, a motorcycle's page, a driver's page and
 * the day, so a note is read the same way wherever it is met: its first line,
 * then the day and what it concerns, and its kind as a badge.
 *
 * Only an incident is coloured, with the alert glyph beside its word: it is
 * the one kind that says something went wrong and somebody has to act, the
 * claim a critical badge makes everywhere else (a task overdue, a paper
 * expired). The other kinds are what a note is about, not a state, and the
 * cash-book rule is that nothing is coloured for what it is — a repair used
 * to be amber and a driver's note violet, colours that meant nothing.
 */
export async function LogEntryKindBadge({ kind }: { kind: LogEntryKind }) {
  const t = await getTranslations();
  const incident = kind === "INCIDENT";
  return (
    <Badge
      tone={incident ? "critical" : "neutral"}
      {...(incident ? { icon: "alert" as const } : {})}
    >
      <span data-testid="log-entry-kind">{enumLabel(t, "logEntryKind", kind)}</span>
    </Badge>
  );
}

type Translator = Awaited<ReturnType<typeof getTranslations<never>>>;

interface Subjects {
  readonly motorcycle: { readonly number: number } | null;
  readonly driver: { readonly name: string } | null;
}

function subjectsOf(entry: Subjects, t: Translator): string {
  const subjects = joinParts(t("common.separator"), [
    entry.motorcycle ? t("motorcycle.label", { number: entry.motorcycle.number }) : null,
    entry.driver ? driverName(entry.driver.name, t) : null,
  ]);
  return subjects || t("logbook.wholeFleet");
}

/** "Moto 5 · Major", "Moto 5", "Major", or what stands for the whole fleet. */
export async function logEntrySubjects(entry: Subjects): Promise<string> {
  return subjectsOf(entry, await getTranslations());
}

export async function LogEntryList({
  entries,
  /** Leave the subjects out of the meta line where every row shares them. */
  withSubjects = true,
  /**
   * The last note the reader had already been shown before a "load more": the
   * anchor `LoadMore` lands on is drawn after it.
   */
  newRowsAfter,
  testId,
}: {
  entries: readonly LogEntryView[];
  withSubjects?: boolean;
  newRowsAfter?: string | undefined;
  testId?: string;
}) {
  const t = await getTranslations();
  const format = await getFormatter();

  // The translator is read once for the list, not once per row.
  const rows = entries.map((entry) => ({
    entry,
    meta: joinParts(t("common.separator"), [
      formatDay(format, entry.day),
      withSubjects ? subjectsOf(entry, t) : null,
      entry.attachments.length > 0
        ? t("attachment.count", { count: entry.attachments.length })
        : null,
    ]),
  }));

  return (
    <RecordList label={t("logbook.title")} testId={testId}>
      {rows.map(({ entry, meta }, index) => (
        <Fragment key={entry.id}>
          {index > 0 && rows[index - 1]?.entry.id === newRowsAfter ? <NewRowsItem /> : null}
          <RecordRow
            href={logEntryHref(entry.id)}
            title={logEntryTitle(entry.text)}
            meta={meta}
            badge={<LogEntryKindBadge kind={entry.kind} />}
            testId="log-entry"
          />
        </Fragment>
      ))}
    </RecordList>
  );
}
