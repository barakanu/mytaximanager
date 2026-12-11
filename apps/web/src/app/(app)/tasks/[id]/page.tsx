import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { isFleetManager } from "@mtm/domain";
import {
  currentBusinessDay,
  getTask,
  selectableDrivers,
  selectableMotorcycles,
} from "@mtm/services";
import { requireUser } from "@/lib/session";
import { loadRecord } from "@/lib/load-record";
import { accountName, driverName } from "@/lib/names";
import { Badge } from "@/components/ui/badge";
import { EntityLinks } from "@/components/ui/entity-link";
import { Card, CardBody } from "@/components/ui/card";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { Notice, Page, PageHeader } from "@/components/ui/page";
import { Fact, FactList } from "@/components/ui/stat";
import { TextLink } from "@/components/ui/text-link";
import { EntityChangeHistory } from "@/features/audit/entity-change-history";
import { RecordedBy } from "@/components/domain/recorded-by";
import { TaskForm } from "@/features/tasks/task-form";
import { UrgencyBadge } from "@/features/tasks/task-row";
import { TaskStateForm } from "@/features/tasks/task-state-form";
import { taskHref } from "@/lib/routes";
import { withCurrent } from "@/lib/fleet-options";
import { enumLabel } from "@mtm/platform/i18n";
import { formatDay } from "@/lib/day";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("task");
  return { title: t("one") };
}

/**
 * One task, on its own page: its facts, the occurrences before and after it,
 * and — for the manager — the correction form and the trail of what changed.
 *
 * The one tap that marks it done or puts it back sits in the header beside
 * the badge, where a thumb reaches it without scrolling past the facts: the
 * tap is what the page is most often opened for.
 */
export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const canManage = isFleetManager(user.role);
  const task = await loadRecord(id, getTask);
  const today = await currentBusinessDay();
  const [t, format, next, motorcycles, drivers] = await Promise.all([
    getTranslations(),
    getFormatter(),
    task.nextId ? getTask(task.nextId) : null,
    canManage ? selectableMotorcycles(today) : [],
    canManage ? selectableDrivers() : [],
  ]);
  const done = task.status === "DONE";

  const motorcycleOptions = withCurrent(motorcycles, task.motorcycle);
  const driverOptions = withCurrent(
    drivers,
    task.driver ? { id: task.driver.id, name: driverName(task.driver.name, t) } : null,
  );

  const about = (
    <EntityLinks
      entities={[
        task.motorcycle
          ? { kind: "motorcycle", id: task.motorcycle.id, number: task.motorcycle.number }
          : null,
        task.driver ? { kind: "driver", id: task.driver.id, name: task.driver.name } : null,
      ]}
      fallback={t("task.general")}
    />
  );

  return (
    <Page width="medium">
      <PageHeader
        back={{
          href: "/tasks",
          screen: t("nav.tasks"),
          testId: "record-back",
        }}
        eyebrow={t("task.one")}
        title={task.title}
        actions={
          <>
            {done ? (
              <Badge tone="neutral" icon="check">
                {t("task.doneBadge")}
              </Badge>
            ) : (
              <UrgencyBadge task={task} today={today} />
            )}
            {canManage ? <TaskStateForm id={task.id} done={done} /> : null}
          </>
        }
      />
      <Card>
        <CardBody className="flex flex-col gap-4">
          <FactList>
            <Fact
              label={t("field.dueOn")}
              value={task.dueOn ? formatDay(format, task.dueOn, "dayFull") : t("task.noDueDate")}
              tone={task.dueOn ? "default" : "muted"}
            />
            <Fact
              label={t("field.recurrence")}
              value={enumLabel(t, "taskRecurrence", task.recurrence)}
              tone="muted"
            />
            <Fact label={t("task.for")} value={about} tone="muted" />
            {task.notes ? (
              <Fact
                label={t("field.notes")}
                value={<span className="whitespace-pre-line">{task.notes}</span>}
                tone="muted"
                className="sm:col-span-2"
              />
            ) : null}
          </FactList>

          {done && task.completedAt ? (
            <p className="text-ink-muted text-sm" data-testid="task-done-note">
              {t("task.doneOnBy", {
                date: format.dateTime(task.completedAt, "instantShortWithTime"),
                name: task.completedBy
                  ? accountName(task.completedBy.name, t)
                  : t("history.system"),
              })}
            </p>
          ) : null}
          {/* A task the worker opened names no author, and says so. */}
          {task.automatic ? (
            <p className="text-ink-faint text-sm" data-testid="task-automatic">
              {t("task.automatic")}
            </p>
          ) : (
            <RecordedBy by={task.createdBy} />
          )}

          {next ? (
            <Notice tone="info" testId="task-next">
              <TextLink href={taskHref(next.id)} tone="quiet">
                {next.dueOn
                  ? t("task.nextCreated", {
                      date: formatDay(format, next.dueOn, "dayLong"),
                    })
                  : t("task.next")}
              </TextLink>
            </Notice>
          ) : null}
          {task.previousId ? (
            <TextLink href={taskHref(task.previousId)} standalone data-testid="task-previous">
              {t("task.previous")}
            </TextLink>
          ) : null}

          {canManage ? (
            <div className="flex flex-col gap-4 pt-4">
              <LazyDisclosure
                summary={t("task.editTitle")}
                icon="edit"
                tone="quiet"
                testId="edit-task-disclosure"
              >
                <TaskForm
                  today={today}
                  task={{
                    id: task.id,
                    title: task.title,
                    notes: task.notes,
                    dueOn: task.dueOn,
                    recurrence: task.recurrence,
                    motorcycleId: task.motorcycle?.id ?? null,
                    driverId: task.driver?.id ?? null,
                  }}
                  motorcycles={motorcycleOptions}
                  drivers={driverOptions}
                />
              </LazyDisclosure>
            </div>
          ) : null}

          <EntityChangeHistory entityType="Task" entityId={task.id} canRevert={canManage} />
        </CardBody>
      </Card>
    </Page>
  );
}
