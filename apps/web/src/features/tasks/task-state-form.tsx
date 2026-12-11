import { useTranslations } from "next-intl";
import { completeTaskAction, reopenTaskAction } from "@/app/actions/tasks";
import { ActionForm, PendingSubmit } from "@/components/ui/action-form";

/**
 * The one-tap act on a task: done, or — for a task marked done — back on
 * the list.
 *
 * A hidden id and a submit, posted to a server action: it works before any
 * JavaScript has arrived, which on a phone at the roadside is often the case.
 * Neither act asks a reason — "done" is a fact about the world, and reopening
 * one marked done by mistake is the correction of a tap, not of the record —
 * so there is no field to refuse on and no state to report; the page
 * re-renders. Once the bundle is there the submit spins until the page
 * answers, and a tap with no network is refused in place instead of reaching
 * the error boundary.
 *
 * The form is chosen by the task's state, so a caller cannot offer "done" on
 * a task already done. `compact` is the row's form: an icon 44 pixels square,
 * named for a screen reader and worded on a wide screen. The record's page
 * gets the full button.
 */
export function TaskStateForm({
  id,
  done,
  compact = false,
}: {
  id: string;
  /** Whether the task is marked done now: the form offers the way back. */
  done: boolean;
  compact?: boolean;
}) {
  const t = useTranslations("task");
  const act = done
    ? ({
        action: reopenTaskAction,
        icon: "undo",
        word: t("reopen"),
        testId: "task-reopen",
      } as const)
    : ({
        action: completeTaskAction,
        icon: "check",
        word: t("done"),
        testId: "task-done",
      } as const);
  const variant = compact ? "ghost" : done ? "secondary" : "primary";
  return (
    <ActionForm action={act.action}>
      <input type="hidden" name="id" value={id} />
      <PendingSubmit
        variant={variant}
        icon={act.icon}
        aria-label={compact ? (done ? t("reopen") : t("markDone")) : undefined}
        className={compact ? "min-w-11 px-3" : undefined}
        data-testid={act.testId}
      >
        <span className={compact ? "sr-only sm:not-sr-only" : undefined}>{act.word}</span>
      </PendingSubmit>
    </ActionForm>
  );
}
