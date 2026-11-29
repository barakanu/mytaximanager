"use client";

import { useTranslations } from "next-intl";
import { Checkbox } from "@/components/ui/field";

/** An open task a leaving can close: what the form lists of it. */
export interface OpenTaskChoice {
  readonly id: string;
  readonly title: string;
}

/**
 * What a motorcycle or a driver leaving the fleet does to their open tasks,
 * proposed in the form that declares it: each listed by its title, and one
 * box, ticked, to close them with the leaving. Unticked, they stay open —
 * out of the day's screen and the morning reminder, on the list.
 *
 * The ids are sent with the form, so the save closes the tasks the manager
 * read here and none that appeared since. Nothing is drawn when there is no
 * open task.
 */
export function CloseTasksField({ tasks }: { tasks: readonly OpenTaskChoice[] }) {
  const t = useTranslations("task");
  if (tasks.length === 0) return null;
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0 sm:col-span-2">
      <Checkbox
        name="closeTasks"
        defaultChecked
        label={t("closeOnLeaving", { count: tasks.length })}
        hint={t("closeOnLeavingHelp")}
        data-testid="close-tasks"
      />
      <ul className="text-ink-muted flex list-disc flex-col gap-1 pl-12 text-sm">
        {tasks.map((task) => (
          <li key={task.id} className="[overflow-wrap:anywhere]">
            {task.title}
            <input type="hidden" name="closeTaskId" value={task.id} />
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
