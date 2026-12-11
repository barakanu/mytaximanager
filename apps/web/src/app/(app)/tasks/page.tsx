import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { TASK_SECTIONS, type TaskSection, isFleetManager, tasksBySection } from "@mtm/domain";
import { currentBusinessDay, listTasks, selectableMotorcycles, taskHistory } from "@mtm/services";
import { requireUser } from "@/lib/session";
import { MOST_ROWS } from "@/lib/accumulated-pages";
import { optionalDriver } from "@/lib/optional-driver";
import { flagParam, idParam } from "@/lib/search-params";
import { driverName } from "@/lib/names";
import { hrefWith } from "@/lib/routes";
import { FilterChip } from "@/components/ui/filter-chip";
import { ButtonLink } from "@/components/ui/button";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { EmptyState, Notice, Page, PageHeader, SectionHeader } from "@/components/ui/page";
import { RecordList } from "@/components/ui/record-row";
import { MotorcycleMenu } from "@/components/layout/motorcycle-menu";
import { TaskRow } from "@/features/tasks/task-row";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("nav");
  return { title: t("tasks") };
}

/** Done tasks shown before the reader asks for the rest. */
const HISTORY_SHOWN = 20;

/** Each section's heading; the sections and their order are the domain's. */
const SECTION_TITLE = {
  OVERDUE: "task.overdue",
  TODAY: "task.dueToday",
  LATER: "task.later",
  UNDATED: "task.noDueDate",
} as const satisfies Record<TaskSection, string>;

/**
 * The to-do list: what is late first, then today's, then what is coming, then
 * what has no day. Everyone reads it; the manager adds to it, marks a task
 * done from the row, and finds what was done under a fold at the end.
 *
 * Opened from a driver's page (`?driver=`), it is that driver's tasks, under
 * a chip that lifts the filter; from a motorcycle's, that motorcycle's.
 */
export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const canManage = isFleetManager(user.role);
  const params = await searchParams;
  const wholeHistory = flagParam(params.history, "all");
  const motorcycleId = idParam(params.motorcycle);
  const requestedDriver = idParam(params.driver);

  const [t, today] = await Promise.all([getTranslations(), currentBusinessDay()]);
  // A driver the link names and the books do not know filters on nobody.
  const driver = requestedDriver ? await optionalDriver(requestedDriver, today) : null;
  const driverId = driver?.id;
  const [open, history, motorcycles] = await Promise.all([
    listTasks({ status: "OPEN", motorcycleId, driverId, limit: MOST_ROWS }),
    // The whole history, when asked for, is bounded like every long list: an
    // archive that grows with the operation is never read without a limit.
    taskHistory(wholeHistory ? MOST_ROWS : HISTORY_SHOWN, { motorcycleId, driverId }),
    selectableMotorcycles(today),
  ]);
  const driverLabel = driver
    ? t("common.driverFilter", { name: driverName(driver.name, t) })
    : null;

  const sections = tasksBySection(open, today);
  const nothingEver = open.length === 0 && history.total === 0;
  const historyCut = history.tasks.length < history.total;

  return (
    <Page width="medium">
      <PageHeader
        place="/tasks"
        title={t("nav.tasks")}
        description={t("task.pageHelp")}
        actions={
          canManage ? (
            <ButtonLink
              href={hrefWith("/tasks/new", { motorcycle: motorcycleId, driver: driverId })}
              variant="primary"
              icon="plus"
              data-testid="new-task"
            >
              {t("task.newTitle")}
            </ButtonLink>
          ) : undefined
        }
        controls={
          // Not drawn at all for a fleet of one motorcycle, where there is
          // nothing to choose between, nor before a first task, where there
          // is nothing to sort.
          motorcycles.length > 1 && !(nothingEver && !motorcycleId) ? (
            <MotorcycleMenu
              motorcycles={motorcycles}
              current={motorcycleId}
              href={(id) => hrefWith("/tasks", { motorcycle: id, driver: driverId })}
              allLabel={t("task.allMotorcycles")}
              label={t("task.filterByMotorcycle")}
              testId="motorcycle-filter"
            />
          ) : undefined
        }
      />

      {driverLabel ? (
        <div>
          <FilterChip
            href={hrefWith("/tasks", { motorcycle: motorcycleId })}
            label={driverLabel}
            removeLabel={t("common.removeFilter", { filter: driverLabel })}
            testId="tasks-driver-filter"
          />
        </div>
      ) : null}

      {nothingEver ? (
        <EmptyState title={t("task.none")} description={t("task.noneHelp")} />
      ) : open.length === 0 ? (
        <Notice tone="positive" testId="tasks-none">
          {t("task.none")}
        </Notice>
      ) : null}

      {TASK_SECTIONS.map((section) => {
        const tasks = sections[section];
        if (tasks.length === 0) return null;
        const id = section.toLowerCase();
        return (
          <section
            key={section}
            className="flex flex-col gap-3"
            data-testid={`tasks-${id}`}
            aria-labelledby={`tasks-${id}-title`}
          >
            <SectionHeader
              title={<span id={`tasks-${id}-title`}>{t(SECTION_TITLE[section])}</span>}
              action={<span className="text-ink-faint text-sm tabular-nums">{tasks.length}</span>}
            />
            <RecordList
              className={section === "OVERDUE" ? "ring-critical/35" : undefined}
              label={t(SECTION_TITLE[section])}
            >
              {tasks.map((task) => (
                <TaskRow key={task.id} task={task} today={today} canManage={canManage} />
              ))}
            </RecordList>
          </section>
        );
      })}

      {history.total > 0 ? (
        <LazyDisclosure
          testId="tasks-history"
          tone="quiet"
          icon="archive"
          summary={t("task.history", { count: history.total })}
        >
          <div className="flex flex-col gap-3">
            <RecordList label={t("task.history", { count: history.total })}>
              {history.tasks.map((task) => (
                <TaskRow key={task.id} task={task} today={today} canManage={canManage} />
              ))}
            </RecordList>
            {historyCut && !wholeHistory ? (
              <div>
                <ButtonLink
                  href={hrefWith("/tasks", {
                    motorcycle: motorcycleId,
                    driver: driverId,
                    history: "all",
                  })}
                  variant="ghost"
                  icon="archive"
                >
                  {t("task.showAll")}
                </ButtonLink>
              </div>
            ) : historyCut ? (
              // Past the bound, the newest are shown and the count says so.
              <p className="text-ink-faint text-xs tabular-nums">
                {t("common.rowsShown", { count: history.tasks.length })}
              </p>
            ) : null}
          </div>
        </LazyDisclosure>
      ) : null}
    </Page>
  );
}
