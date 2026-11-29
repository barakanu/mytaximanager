import type { Metadata, Route } from "next";
import { getTranslations } from "next-intl/server";
import { LOG_ENTRY_KINDS, LogEntryKind, isFleetManager, isMemberOf } from "@mtm/domain";
import { currentBusinessDay, listLogEntries, listMotorcycles } from "@mtm/services";
import { requireUser } from "@/lib/session";
import { LogEntryList } from "@/features/logbook/log-entry-list";
import { MotorcycleMenu } from "@/components/layout/motorcycle-menu";
import { SearchForm } from "@/components/ui/search-form";
import { ButtonLink } from "@/components/ui/button";
import { FilterChip } from "@/components/ui/filter-chip";
import { EmptyState, Notice, Page, PageHeader } from "@/components/ui/page";
import { Segmented } from "@/components/ui/segmented";
import { MOST_ROWS, accumulatedPage } from "@/lib/accumulated-pages";
import { hrefWith } from "@/lib/routes";
import { driverName } from "@/lib/names";
import { firstParam, idParam, readSearchTerm } from "@/lib/search-params";
import { LoadMore } from "@/components/ui/load-more";
import { enumLabel } from "@mtm/platform/i18n";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("nav");
  return { title: t("logbook") };
}

/**
 * The logbook: what happened, day by day.
 *
 * A partner reads it as they read the journal; the manager writes in it. The
 * list is the screen: the filters sit in the header, one line each, and a
 * note opens its own page for the photographs, the correction and the trail.
 */
export default async function LogbookPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const isManager = isFleetManager(user.role);
  const t = await getTranslations();

  const params = await searchParams;
  const kindParam = firstParam(params.kind);
  const kind = kindParam && isMemberOf(LogEntryKind, kindParam) ? kindParam : undefined;
  const motorcycleId = idParam(params.motorcycle);
  const driverId = idParam(params.driver);
  const q = readSearchTerm(params.q);
  const through = firstParam(params.through);

  const [page, motorcycles] = await Promise.all([
    accumulatedPage(through, (request) =>
      listLogEntries({
        ...(kind ? { kind } : {}),
        ...(motorcycleId ? { motorcycleId } : {}),
        ...(driverId ? { driverId } : {}),
        ...(q ? { q } : {}),
        ...request,
      }),
    ),
    // Every motorcycle, sold ones included: an accident on a motorcycle since
    // sold is still in the logbook, and still worth finding.
    currentBusinessDay().then((today) => listMotorcycles({ limit: MOST_ROWS }, today)),
  ]);
  const entries = page.rows;

  // What this screen carries from one link to the next, named once. The
  // paging cursor is deliberately not in it: changing a filter starts the
  // list again from the latest notes.
  const query = {
    kind,
    motorcycle: motorcycleId,
    driver: driverId,
    q: q || undefined,
  };
  const withParams = (changes: Record<string, string | undefined>): Route =>
    hrefWith("/logbook", { ...query, ...changes });

  const motorcycleLabel = (id: string) => {
    const number = motorcycles.find((motorcycle) => motorcycle.id === id)?.number;
    return number === undefined ? t("motorcycle.one") : t("motorcycle.label", { number });
  };
  // The driver's name comes with the notes: a filter on a driver the fleet
  // has no note about is lifted through a chip that names the role instead.
  const driverLabel = (id: string) => {
    const named = entries.find((entry) => entry.driver?.id === id)?.driver;
    return named ? driverName(named.name, t) : t("driver.one");
  };
  const narrowed = kind !== undefined || motorcycleId !== undefined || driverId !== undefined;
  // No note yet, and nothing asked for: no search and no filter to sort a
  // list that holds nothing — the empty state and its button are the screen.
  const nothingYet = entries.length === 0 && !narrowed && !q && !through;

  return (
    <Page width="medium">
      <PageHeader
        place="/logbook"
        title={t("logbook.title")}
        description={t("logbook.pageHelp")}
        actions={
          isManager ? (
            <ButtonLink href="/logbook/new" variant="primary" icon="plus" data-testid="logbook-new">
              {t("logbook.newTitle")}
            </ButtonLink>
          ) : undefined
        }
        controls={
          nothingYet ? undefined : (
            <div className="flex flex-col gap-3">
              <SearchForm
                action="/logbook"
                q={q}
                extra={{ ...query, q: undefined }}
                placeholder={t("logbook.searchHelp")}
              />
              <div className="flex flex-wrap items-center gap-2">
                <div className="contents" data-testid="logbook-kinds">
                  <Segmented
                    label={t("field.kind")}
                    size="sm"
                    options={[
                      {
                        key: "all",
                        href: withParams({ kind: undefined }),
                        label: t("logbook.filterAll"),
                        current: kind === undefined,
                      },
                      ...LOG_ENTRY_KINDS.map((value) => ({
                        key: value,
                        href: withParams({ kind: value }),
                        label: enumLabel(t, "logEntryKind", value),
                        current: kind === value,
                      })),
                    ]}
                  />
                </div>
                {motorcycles.length > 0 ? (
                  <MotorcycleMenu
                    motorcycles={motorcycles}
                    current={motorcycleId}
                    // Every other filter is carried along: narrowing to one
                    // motorcycle keeps the kind and the search term.
                    href={(id) => withParams({ motorcycle: id })}
                    allLabel={t("logbook.allMotorcycles")}
                    label={t("motorcycle.many")}
                    testId="logbook-motorcycle-menu"
                  />
                ) : null}
              </div>
            </div>
          )
        }
      />

      {motorcycleId || driverId || q ? (
        <div className="flex flex-wrap items-center gap-2" data-testid="logbook-filters">
          {motorcycleId ? (
            <FilterChip
              href={withParams({ motorcycle: undefined })}
              label={motorcycleLabel(motorcycleId)}
              removeLabel={t("common.removeFilter", { filter: motorcycleLabel(motorcycleId) })}
            />
          ) : null}
          {driverId ? (
            <FilterChip
              href={withParams({ driver: undefined })}
              label={driverLabel(driverId)}
              removeLabel={t("common.removeFilter", { filter: driverLabel(driverId) })}
            />
          ) : null}
          {q ? (
            <FilterChip
              href={withParams({ q: undefined })}
              label={q}
              removeLabel={t("common.removeFilter", { filter: q })}
              testId="search-filter"
            />
          ) : null}
        </div>
      ) : null}

      {page.truncated ? (
        <Notice tone="info">{t("common.latestRowsLeftOff", { count: MOST_ROWS })}</Notice>
      ) : null}

      {entries.length === 0 ? (
        <EmptyState
          title={
            q
              ? t("common.noMatch", { term: q })
              : narrowed
                ? t("logbook.noneMatching")
                : t("logbook.none")
          }
          description={q || narrowed ? undefined : t("logbook.noneHelp")}
        />
      ) : (
        <LogEntryList entries={entries} newRowsAfter={through} testId="logbook-list" />
      )}

      <LoadMore
        next={page.next ? withParams({ through: page.next }) : null}
        back={through ? withParams({ through: undefined }) : null}
        shown={entries.length}
      />
    </Page>
  );
}
