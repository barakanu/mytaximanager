import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { isFleetManager } from "@mtm/domain";
import {
  currentBusinessDay,
  getLogEntry,
  selectableDrivers,
  selectableMotorcycles,
} from "@mtm/services";
import { requireUser } from "@/lib/session";
import { loadRecord } from "@/lib/load-record";
import { accountName } from "@/lib/names";
import { EntityChangeHistory } from "@/features/audit/entity-change-history";
import { LogEntryForm } from "@/features/logbook/log-entry-form";
import { LogEntryKindBadge, logEntrySubjects } from "@/features/logbook/log-entry-list";
import { RecordAttachments } from "@/features/documents/record-attachments";
import { Card, CardBody } from "@/components/ui/card";
import { EntityLink, EntityLinks } from "@/components/ui/entity-link";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { Page, PageHeader } from "@/components/ui/page";
import { withCurrent } from "@/lib/fleet-options";
import { formatDay } from "@/lib/day";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("logbook");
  return { title: t("one") };
}

/**
 * One note: the day it is about, what it concerns, what was written, and the
 * photographs behind it. The manager corrects it here, with a reason, and
 * reads who changed what; a partner reads the note and opens its photographs.
 */
export default async function LogEntryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const manager = isFleetManager(user.role);
  const entry = await loadRecord(id, getLogEntry);
  const today = manager ? await currentBusinessDay() : entry.day;
  const [t, format, subjects, motorcycles, drivers] = await Promise.all([
    getTranslations(),
    getFormatter(),
    logEntrySubjects(entry),
    manager ? selectableMotorcycles(today) : Promise.resolve([]),
    manager ? selectableDrivers() : Promise.resolve([]),
  ]);

  return (
    <Page width="medium">
      <PageHeader
        back={{
          href: "/logbook",
          screen: t("nav.logbook"),
          testId: "record-back",
        }}
        eyebrow={t("logbook.one")}
        // The day the note is about leads to that day's screen, where the
        // takings and the other notes of the day are read.
        title={
          <EntityLink entity={{ kind: "day", day: entry.day }} tone="quiet">
            {formatDay(format, entry.day, "dayFull")}
          </EntityLink>
        }
        description={
          <>
            {t("common.labelled", { label: t("logbook.for") })}{" "}
            <span data-testid="log-entry-subjects">
              <EntityLinks
                entities={[
                  entry.motorcycle
                    ? {
                        kind: "motorcycle",
                        id: entry.motorcycle.id,
                        number: entry.motorcycle.number,
                      }
                    : null,
                  entry.driver
                    ? { kind: "driver", id: entry.driver.id, name: entry.driver.name }
                    : null,
                ]}
                fallback={subjects}
              />
            </span>
          </>
        }
        actions={<LogEntryKindBadge kind={entry.kind} />}
      />

      <Card>
        <CardBody className="flex flex-col gap-4">
          <p
            className="text-ink text-base [overflow-wrap:anywhere] whitespace-pre-wrap"
            data-testid="log-entry-body"
          >
            {entry.text}
          </p>
          <p className="text-ink-faint text-sm">
            {t("logbook.writtenBy", {
              name: accountName(entry.createdBy?.name, t),
              date: format.dateTime(entry.createdAt, "dayLong"),
            })}
          </p>

          {manager || entry.attachments.length > 0 ? (
            <div className="flex flex-col gap-2 pt-4">
              <p className="text-ink-faint text-xs">{t("logbook.attachments")}</p>
              <RecordAttachments
                subject={{ logEntryId: entry.id }}
                // A photograph documents the day the note is about, not the
                // day it is taken: an accident report added a week later is
                // filed under the accident.
                day={entry.day}
                initial={entry.attachments}
                readOnly={!manager}
              />
            </div>
          ) : null}

          {manager ? (
            <div className="flex flex-col gap-3 pt-4">
              {/* Not rendered until opened: the page is read far more often
                  than the note is rewritten. */}
              <LazyDisclosure
                summary={t("logbook.editTitle")}
                icon="edit"
                tone="quiet"
                testId="edit-log-entry-disclosure"
              >
                <LogEntryForm
                  today={today}
                  entryId={entry.id}
                  values={{
                    day: entry.day,
                    kind: entry.kind,
                    text: entry.text,
                    motorcycleId: entry.motorcycle?.id ?? null,
                    driverId: entry.driver?.id ?? null,
                  }}
                  // The subjects the note already names stay offered, even a
                  // motorcycle since sold or a driver since gone: a correction
                  // of the wording must not silently drop who it was about.
                  motorcycles={withCurrent(motorcycles, entry.motorcycle)}
                  drivers={withCurrent(drivers, entry.driver)}
                />
              </LazyDisclosure>
              <EntityChangeHistory entityType="LogEntry" entityId={entry.id} canRevert={manager} />
            </div>
          ) : null}
        </CardBody>
      </Card>
    </Page>
  );
}
