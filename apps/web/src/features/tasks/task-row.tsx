import { getFormatter, getTranslations } from "next-intl/server";
import { type BusinessDay, dayCount, taskUrgency } from "@mtm/domain";
import type { TaskRecord } from "@mtm/services";
import { Badge } from "@/components/ui/badge";
import { RecordRow } from "@/components/ui/record-row";
import { TaskStateForm } from "@/features/tasks/task-state-form";
import { joinParts } from "@/components/domain/row-parts";
import { accountName, driverName } from "@/lib/names";
import { taskHref } from "@/lib/routes";
import { enumLabel } from "@mtm/platform/i18n";
import { formatDay } from "@/lib/day";
import { loadFleetTerms } from "@/lib/fleet-terms.server";

/**
 * One task in a list: what it is, what it is about and when, how pressing it
 * is, and — for the manager — the one tap that marks it done.
 *
 * The same row on the list screen, the day's screen and a motorcycle's or a
 * driver's page, so a task reads the same everywhere it appears. A done task
 * says when and by whom instead of when it was due, and offers the way back.
 * One the application opened — the renewal of a paper — says so.
 */
export async function TaskRow({
  task,
  today,
  canManage,
}: {
  task: TaskRecord;
  today: BusinessDay;
  canManage: boolean;
}) {
  const t = await getTranslations();
  const format = await getFormatter();
  const done = task.status === "DONE";

  const meta: string[] = [];
  if (task.motorcycle) meta.push(t("motorcycle.label", { number: task.motorcycle.number }));
  if (task.driver) meta.push(driverName(task.driver.name, t));
  if (done && task.completedAt) {
    meta.push(
      t("task.doneOnBy", {
        date: format.dateTime(task.completedAt, "instantNumeric"),
        name: task.completedBy ? accountName(task.completedBy.name, t) : t("history.system"),
      }),
    );
  } else if (task.dueOn) {
    meta.push(formatDay(format, task.dueOn));
  }
  if (task.recurrence !== "NONE") {
    meta.push(enumLabel(t, "taskRecurrence", task.recurrence));
  }
  if (task.automatic) meta.push(t("task.automatic"));

  return (
    <RecordRow
      href={taskHref(task.id)}
      title={task.title}
      meta={joinParts(t("common.separator"), meta)}
      badge={
        done ? (
          <Badge tone="neutral">{t("task.doneBadge")}</Badge>
        ) : (
          <UrgencyBadge task={task} today={today} />
        )
      }
      stackBadge
      action={canManage ? <TaskStateForm id={task.id} done={done} compact /> : undefined}
      testId={`task-${task.id}`}
    />
  );
}

/**
 * How pressing an open task is, as a badge — or nothing, for one that is not
 * pressing at all: a badge on every row is a badge nobody reads.
 */
export async function UrgencyBadge({ task, today }: { task: TaskRecord; today: BusinessDay }) {
  const [t, { settings }] = await Promise.all([getTranslations("task"), loadFleetTerms()]);
  switch (taskUrgency(task.dueOn, today, settings.taskSoonDays)) {
    case "OVERDUE":
      return (
        <Badge tone="critical" icon="alert">
          {t("overdue")}
        </Badge>
      );
    case "TODAY":
      return <Badge tone="warning">{t("dueToday")}</Badge>;
    case "SOON":
      return <Badge tone="info">{t("dueIn", { count: dayCount(today, task.dueOn!) })}</Badge>;
    default:
      return null;
  }
}
