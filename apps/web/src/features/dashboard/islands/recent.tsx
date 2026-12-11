import { Fragment } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import { dateToBusinessDay } from "@mtm/domain";
import { journal } from "@mtm/services";
import { Money } from "@/components/domain/money";
import { Badge } from "@/components/ui/badge";
import { EntityLink } from "@/components/ui/entity-link";
import { Icon } from "@/components/ui/icon";
import { EmptyState, SectionHeader } from "@/components/ui/page";
import { RecordDay, RecordList, RecordRow } from "@/components/ui/record-row";
import { TextLink } from "@/components/ui/text-link";
import { CorrectionBadge } from "@/features/ledger/record/correction-badge";
import { LedgerLabel } from "@/features/ledger/record/ledger-label";
import { formatDay } from "@/lib/day";
import { groupByDay, groupMovements, sourceCorrectsId } from "@/lib/journal";
import { sourceHref } from "@/lib/routes";

/**
 * The most recent movements, enough to recognise the week without scrolling.
 *
 * Legs are fetched, movements are shown: one day's takings writes two rows, so
 * the query has to reach further back than the number of lines on screen.
 */
const RECENT_MOVEMENTS = 8;
const RECENT_LEGS = RECENT_MOVEMENTS * 3;

/**
 * The last movements, one row each, opening the record they came from.
 *
 * A movement rather than a leg: a day's takings that landed in two accounts is
 * one sum of money here, and the cash book is where the legs are read. Ruled
 * by day like the cash book, without the balance: a list of the last few
 * movements has no period whose close it could work back from.
 *
 * A reversal wears the correction badge. The record that replaced a voided
 * one cannot yet: the journal's rows name their record's id and label, not
 * its `correctsId`, so the successor is told apart only on its own page.
 */
export async function DashboardRecent() {
  const t = await getTranslations();
  const format = await getFormatter();
  const recent = await journal({ limit: RECENT_LEGS });
  const movements = groupMovements(recent).slice(0, RECENT_MOVEMENTS);
  const days = groupByDay(movements, (movement) => dateToBusinessDay(movement.entries[0]!.date));

  return (
    <section className="flex flex-col gap-3">
      <SectionHeader
        title={t("dashboard.recentActivity")}
        action={
          <TextLink href="/cashbook" standalone className="gap-1">
            {t("common.seeAll")}
            <Icon name="chevronRight" size="1em" />
          </TextLink>
        }
      />
      {movements.length === 0 ? (
        <EmptyState title={t("common.emptyState")} />
      ) : (
        <RecordList label={t("dashboard.recentActivity")} testId="recent-activity">
          {days.map((day) => (
            <Fragment key={day.day}>
              <RecordDay
                label={
                  <EntityLink entity={{ kind: "day", day: day.day }} tone="quiet">
                    {formatDay(format, day.day, "dayShortWeekday")}
                  </EntityLink>
                }
              />
              {day.rows.map((movement) => {
                const head = movement.entries[0]!;
                const correctsId = head.reversesId ? null : sourceCorrectsId(head);
                return (
                  <RecordRow
                    key={movement.key}
                    href={sourceHref(head) ?? undefined}
                    title={<LedgerLabel entry={head} />}
                    badge={
                      // Only when there is one to draw: the slot, and the gap
                      // before it, are drawn for anything handed over.
                      movement.internal || head.reversesId || correctsId ? (
                        <span className="flex items-center gap-2">
                          <CorrectionBadge reversesId={head.reversesId} correctsId={correctsId} />
                          {movement.internal ? (
                            <Badge tone="neutral">{t("ledgerKind.TRANSFER")}</Badge>
                          ) : null}
                        </span>
                      ) : null
                    }
                    amount={<Money amount={movement.amount} signed={!movement.internal} />}
                  />
                );
              })}
            </Fragment>
          ))}
        </RecordList>
      )}
    </section>
  );
}
