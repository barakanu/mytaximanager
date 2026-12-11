import { getTranslations } from "next-intl/server";
import type { BusinessDay } from "@mtm/domain";
import { tasksDue } from "@mtm/services";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { RecordList } from "@/components/ui/record-row";
import { TextLink } from "@/components/ui/text-link";
import { TaskRow } from "@/features/tasks/task-row";
import { cn } from "@/lib/cn";

/** A list drawn inside a card: no surface of its own, its rows apart by their hairlines. */
const FLUSH = "rounded-none bg-transparent shadow-none";

/**
 * What has to be done today, for the day's screen.
 *
 * The late tasks and today's, each with its one-tap "done"; the week's under
 * a fold, because a task due on Thursday is not what Monday's screen is for.
 * Nothing at all when nothing is due: an empty card saying so would be one
 * more thing between the manager and the first motorcycle.
 *
 * Embedded by the day's page: `<TasksDue today={today} canManage={canWrite} />`.
 */
export async function TasksDue({
  today,
  canManage,
}: {
  today: BusinessDay;
  /** Whether the reader may mark a task done: the manager, never a partner. */
  canManage: boolean;
}) {
  const due = await tasksDue(today);
  const pressing = [...due.overdue, ...due.today];
  if (pressing.length === 0 && due.soon.length === 0) return null;
  const t = await getTranslations("task");

  return (
    <Card data-testid="tasks-due">
      <CardHeader
        title={t("sectionToday")}
        action={
          <TextLink href="/tasks" standalone>
            {t("allTasks")}
          </TextLink>
        }
      />
      {/* The rows run to the card's edges, divided by rules only: a ringed
          list inside a ringed card is two frames around one thing. */}
      <CardBody className="flex flex-col gap-3 px-0 pt-3 pb-3 sm:px-0">
        {pressing.length > 0 ? (
          <RecordList label={t("sectionToday")} className={FLUSH}>
            {pressing.map((task) => (
              <TaskRow key={task.id} task={task} today={today} canManage={canManage} />
            ))}
          </RecordList>
        ) : null}
        {due.soon.length > 0 ? (
          <LazyDisclosure
            summary={t("dueSoonCount", { count: due.soon.length })}
            icon="calendar"
            tone="quiet"
            testId="tasks-soon"
            className="px-4 sm:px-5"
          >
            <RecordList label={t("dueSoon")} className={cn(FLUSH, "-mx-4 sm:-mx-5")}>
              {due.soon.map((task) => (
                <TaskRow key={task.id} task={task} today={today} canManage={canManage} />
              ))}
            </RecordList>
          </LazyDisclosure>
        ) : null}
      </CardBody>
    </Card>
  );
}
