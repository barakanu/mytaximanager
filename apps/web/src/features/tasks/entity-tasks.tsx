import { getTranslations } from "next-intl/server";
import { currentBusinessDay, listTasks } from "@mtm/services";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState, SectionHeader } from "@/components/ui/page";
import { TextLink } from "@/components/ui/text-link";
import { RecordList } from "@/components/ui/record-row";
import { TaskRow } from "@/features/tasks/task-row";
import { hrefWith } from "@/lib/routes";

/** How many open tasks a record's page lists before pointing at the list. */
const SHOWN = 10;

/**
 * The open tasks about one motorcycle or one driver, for its own page, with
 * the way to add one already attached to it.
 *
 * Embedded by a motorcycle's page as `<EntityTasks motorcycleId={id}
 * canManage={isManager} />` and by a driver's as `<EntityTasks driverId={id}
 * canManage={isManager} />`. Given both, it lists the tasks about both at
 * once — "talk to the driver of moto 3" — which is rarely what a page wants.
 *
 * The heading level follows the page, as the papers and the logbook sections
 * do: at level 3 by default this one section sat a rank below its neighbours.
 */
export async function EntityTasks({
  motorcycleId,
  driverId,
  canManage,
  level = 2,
}: {
  motorcycleId?: string;
  driverId?: string;
  canManage: boolean;
  /** The heading level of the section this sits in. */
  level?: 2 | 3;
}) {
  const [tasks, today, t] = await Promise.all([
    listTasks({ status: "OPEN", motorcycleId, driverId, limit: SHOWN }),
    currentBusinessDay(),
    getTranslations(),
  ]);
  // The whole list, filtered on the same record: what is done, and what the
  // first ten leave out.
  const seeAll = hrefWith("/tasks", { motorcycle: motorcycleId, driver: driverId });

  return (
    <section className="flex flex-col gap-3" data-testid="entity-tasks">
      <SectionHeader
        level={level}
        title={t("task.many")}
        action={
          <span className="flex items-center gap-4">
            <TextLink href={seeAll} standalone data-testid="entity-tasks-all">
              {t("common.seeAll")}
            </TextLink>
            {canManage ? (
              <ButtonLink
                href={hrefWith("/tasks/new", { motorcycle: motorcycleId, driver: driverId })}
                // The same weight as the logbook's "new note" beside it: two
                // sections offering the same act should not invite it unequally.
                variant="secondary"
                size="sm"
                icon="plus"
                data-testid="new-task"
              >
                {t("task.newTitle")}
              </ButtonLink>
            ) : null}
          </span>
        }
      />
      {tasks.length === 0 ? (
        <EmptyState compact title={t("task.none")} />
      ) : (
        <RecordList label={t("task.many")}>
          {tasks.map((task) => (
            <TaskRow key={task.id} task={task} today={today} canManage={canManage} />
          ))}
        </RecordList>
      )}
    </section>
  );
}
