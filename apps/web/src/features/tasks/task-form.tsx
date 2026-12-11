"use client";

import { useTranslations } from "next-intl";
import { TaskRecurrence, membersOf, type BusinessDay } from "@mtm/domain";
import { createTaskAction, updateTaskAction } from "@/app/actions/tasks";
import { ChangeReasonField } from "@/components/domain/change-reason-field";
import { RecordForm } from "@/components/domain/record-form";
import { DriverSelect, EnumSelect, MotorcycleSelect } from "@/components/domain/selects";
import { DateField } from "@/components/ui/date-field";
import { FormGrid, Input, LabelledField, Textarea } from "@/components/ui/field";
import { fieldMessage } from "@/lib/messages";

/**
 * What a task says: its title, when it is due, whether it comes round again,
 * what it is about, and any notes.
 *
 * One form for a new task and for correcting one. A correction carries the
 * task's id and the reason every master-data change asks for; a new task is
 * sent to the list once saved, by the action itself. A new task is a page of
 * its own, so its save is pinned above the phone's bar; a correction sits
 * folded on the task's page, where the row of actions is in flow.
 *
 * The due day is a plan: the field is the one kind of date allowed to lie
 * ahead, because "service the motorcycles at the end of next month" is
 * exactly what this form is for.
 */

export interface TaskFormValues {
  readonly title: string;
  readonly notes: string | null;
  readonly dueOn: BusinessDay | null;
  readonly recurrence: TaskRecurrence;
  readonly motorcycleId: string | null;
  readonly driverId: string | null;
}

export function TaskForm({
  today,
  task,
  initial,
  motorcycles,
  drivers,
}: {
  today: BusinessDay;
  /** The task being corrected. Absent for a new one. */
  task?: { readonly id: string } & TaskFormValues;
  /** What a new task's fields open on: the motorcycle or driver whose page sent the manager here. */
  initial?: Partial<TaskFormValues>;
  motorcycles: readonly { readonly id: string; readonly number: number }[];
  drivers: readonly { readonly id: string; readonly name: string }[];
}) {
  const t = useTranslations();
  const values: TaskFormValues = {
    title: task?.title ?? initial?.title ?? "",
    notes: task?.notes ?? initial?.notes ?? null,
    dueOn: task?.dueOn ?? initial?.dueOn ?? null,
    recurrence: task?.recurrence ?? initial?.recurrence ?? "NONE",
    motorcycleId: task?.motorcycleId ?? initial?.motorcycleId ?? null,
    driverId: task?.driverId ?? initial?.driverId ?? null,
  };
  const editing = task !== undefined;

  return (
    <RecordForm
      action={editing ? updateTaskAction : createTaskAction}
      submitLabel={editing ? t("common.save") : t("common.add")}
      // "Enregistrer" carries no mark, here as on every form: the check is
      // the mark of what was collected or done.
      {...(editing ? {} : { submitIcon: "plus" as const })}
      actions={editing ? "inline" : "sticky"}
      resetOnSuccess={false}
      successLabel={editing ? t("task.updated") : t("task.created")}
      testId={editing ? "edit-task" : "add-task"}
    >
      {(errors) => (
        <FormGrid>
          {editing ? <input type="hidden" name="id" value={task.id} /> : null}
          <LabelledField
            className="sm:col-span-2"
            label={t("field.title")}
            error={fieldMessage(t, errors, "title")}
            render={(control) => (
              <Input
                {...control}
                name="title"
                defaultValue={values.title}
                maxLength={200}
                required
                autoComplete="off"
                data-testid="task-title"
              />
            )}
          />
          <LabelledField
            label={t("common.optional", { label: t("field.dueOn") })}
            error={fieldMessage(t, errors, "dueOn")}
            render={(control) => (
              <DateField
                {...control}
                today={today}
                plan
                name="dueOn"
                defaultValue={values.dueOn ?? ""}
                data-testid="task-due-on"
              />
            )}
          />
          <LabelledField
            label={t("field.recurrence")}
            error={fieldMessage(t, errors, "recurrence")}
            render={(control) => (
              <EnumSelect
                {...control}
                namespace="taskRecurrence"
                values={membersOf(TaskRecurrence)}
                name="recurrence"
                defaultValue={values.recurrence}
              />
            )}
          />
          <LabelledField
            label={t("field.motorcycleId")}
            error={fieldMessage(t, errors, "motorcycleId")}
            render={(control) => (
              <MotorcycleSelect
                {...control}
                name="motorcycleId"
                defaultValue={values.motorcycleId ?? ""}
                motorcycles={motorcycles}
                empty="wholeFleet"
              />
            )}
          />
          <LabelledField
            label={t("common.optional", { label: t("field.driverId") })}
            error={fieldMessage(t, errors, "driverId")}
            render={(control) => (
              <DriverSelect
                {...control}
                name="driverId"
                defaultValue={values.driverId ?? ""}
                drivers={drivers}
                empty="none"
              />
            )}
          />
          <LabelledField
            className="sm:col-span-2"
            label={t("common.optional", { label: t("field.notes") })}
            error={fieldMessage(t, errors, "notes")}
            render={(control) => (
              <Textarea
                {...control}
                name="notes"
                defaultValue={values.notes ?? ""}
                maxLength={2000}
                rows={3}
              />
            )}
          />
          {editing ? <ChangeReasonField error={errors.reason} /> : null}
        </FormGrid>
      )}
    </RecordForm>
  );
}
