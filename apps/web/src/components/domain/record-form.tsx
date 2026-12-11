"use client";

import {
  type ReactNode,
  startTransition,
  useActionState,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { useLocale, useTranslations } from "next-intl";
import { log } from "@mtm/platform/observability";
import type { FormState } from "@/lib/form-action";
import { mutationIdAfter } from "@/components/domain/mutation-id";
import { Button } from "@/components/ui/button";
import { FormActions } from "@/components/ui/form-actions";
import { FormAlert } from "@/components/ui/form-alert";
import { LiveFields } from "@/components/ui/live-fields";
import { Icon } from "@/components/ui/icon";
import { useToast } from "@/components/ui/use-toast";
import { classifyActionFailure } from "@/lib/action-failure";
import { cn } from "@/lib/cn";
import { translateMessage } from "@/lib/messages";

/**
 * A form bound to a server action.
 *
 * Centralised so every form in the application reports failure the same way:
 * field errors next to their field, anything else in one alert above the submit
 * button. Silence on failure is the one outcome this must never produce.
 *
 * That includes the network. A server action with no connection rejects in the
 * browser, and a rejection reached the error boundary, which replaced the
 * screen and everything typed on it. It is answered here instead, with what was
 * typed left in place to send again.
 *
 * The form is not reset by React after an answer either. React resets a form
 * whose `action` is a function once that action returns — whatever it returns —
 * so a refused entry came back with its fields emptied. Submitting through
 * `onSubmit` in a transition keeps them; `resetOnSuccess` is the one reset.
 *
 * Success is reported beside the button, withdrawn after a moment, and as the
 * toast that survives leaving the page — the same two channels a queued form
 * uses, so a contribution saved on its own page is confirmed the way an
 * expense is. The toast is the one that is announced.
 *
 * The actions sit in a `FormActions` bar: pinned above the phone's bottom
 * navigation when the form is a page (`actions="sticky"`), an ordinary row
 * when it sits inside a disclosure. No form draws its own submit row.
 */

/** How long the acknowledgement stays up. Long enough to read, short enough to trust. */
const ACKNOWLEDGEMENT_MS = 4000;

export function RecordForm({
  action,
  submitLabel,
  submitIcon,
  variant = "primary",
  actions = "inline",
  children,
  resetOnSuccess = true,
  mintsMutationId = false,
  testId,
  successLabel,
  /** Extra controls beside the submit — a cancel, a secondary path. */
  secondary,
  submitDisabled = false,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  submitLabel: string;
  submitIcon?: "plus" | "check" | "undo" | "trash" | "close";
  variant?: "primary" | "secondary" | "danger";
  /** Where the submit row sits: pinned above the bottom bar on a form page, in flow elsewhere. */
  actions?: "sticky" | "inline";
  /** Given the field errors, and the arguments any of them needs (minutes to wait). */
  children: (
    fieldErrors: Record<string, string>,
    params: Record<string, string | number>,
  ) => ReactNode;
  resetOnSuccess?: boolean;
  /**
   * Renders and rotates the form's own `clientMutationId`.
   *
   * The id is what makes a retry harmless: a save whose answer the network
   * swallowed is sent again carrying the same id, and the server records it
   * once. So it is minted here, once per entry, and replaced only after the
   * server has accepted the last one — never after a refusal, which would
   * turn the next tap into a second record, and never on a render.
   *
   * Say so on every form that writes money from the field.
   * `lib/form-action.ts` holds the server half of this rule, and refuses a
   * write that carries no id rather than inventing one.
   */
  mintsMutationId?: boolean;
  /** Lets a test address one form when a screen carries several alike. */
  testId?: string;
  /** What was recorded, when a generic acknowledgement would say less. */
  successLabel?: string;
  secondary?: ReactNode;
  /**
   * Holds the submit shut. For a form whose action is irreversible and which
   * asks for an acknowledgement first — the control stays visible, because a
   * button that is not there cannot be understood.
   */
  submitDisabled?: boolean;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const toast = useToast();
  const formRef = useRef<HTMLFormElement>(null);
  const [state, dispatch, pending] = useActionState<FormState, FormData>(
    async (previous, formData) => {
      try {
        return await action(previous, formData);
      } catch (error) {
        const failure = classifyActionFailure(error, navigator.onLine);
        if (failure === "navigation") throw error;
        if (failure === "unexpected") report(error);
        return {
          errorKey:
            failure === "network"
              ? "errors.networkUnavailable"
              : // A session that lapsed while the form was open is answered
                // here, with the fields still holding what was typed and a
                // way to sign in beside them — not by the redirect, which
                // would have replaced the whole screen with the sign-in page.
                failure === "signedOut"
                ? "errors.NON_AUTHENTICATED"
                : "errors.INTERNAL",
        };
      }
    },
    {},
  );
  const [acknowledged, setAcknowledged] = useState(false);
  const [mutationId, setMutationId] = useState(() => crypto.randomUUID());
  const alertRef = useRef<HTMLParagraphElement>(null);

  // A refusal is brought into view. On a phone a form is two screens tall,
  // and the thumb rests on the submit at the bottom: a field marked wrong
  // above the fold, with no form-level alert, looked like a spinner that
  // stopped and nothing else. The first invalid field takes focus; failing
  // that, the alert does — either scrolls to where the answer is.
  useEffect(() => {
    if (state.ok) return;
    const hasFieldErrors = Object.keys(state.fieldErrors ?? {}).length > 0;
    if (!hasFieldErrors && !state.errorKey) return;
    const invalid = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    (invalid ?? alertRef.current)?.focus();
  }, [state]);

  // An effect event, not a dependency: this closes over props that change on
  // every render. As a dependency it re-ran the success handling on every
  // render — resetting the form and minting an id each time — so a saved form
  // looped for as long as the page stayed open, wiped whatever was typed into
  // it next, and starved the page's next action of the render that would have
  // shown its result.
  const succeeded = useEffectEvent(() => {
    if (resetOnSuccess) formRef.current?.reset();
    toast.push("positive", successLabel ?? t("common.saved"));
  });

  // Once per answer from the server: `state` is a new object for each one.
  useEffect(() => {
    // The only place the id changes, and `mutationIdAfter` decides whether it
    // does: a fresh one after an accepted entry, the same one after anything
    // else, so the retry that follows is the same entry.
    setMutationId((current) => mutationIdAfter(state, current, () => crypto.randomUUID()));
    if (!state.ok) return;
    succeeded();
    setAcknowledged(true);
    const timer = setTimeout(() => setAcknowledged(false), ACKNOWLEDGEMENT_MS);
    return () => clearTimeout(timer);
  }, [state]);

  return (
    <form
      ref={formRef}
      // Kept for a submit before the page has hydrated, which React refuses
      // rather than letting the browser post the fields somewhere.
      action={dispatch}
      onSubmit={(event) => {
        event.preventDefault();
        // The form's fields, and nothing else: no submit in this application
        // carries a `name`, so there is no button of its own to send. A form
        // that grows one — two submits that mean different things — has to add
        // that entry here, because this is the whole of what the action reads.
        const formData = new FormData(event.currentTarget);
        startTransition(() => dispatch(formData));
      }}
      data-testid={testId}
    >
      {mintsMutationId ? <input type="hidden" name="clientMutationId" value={mutationId} /> : null}

      {/* Held still until the form is live: a controlled field among the
          children would lose what was typed into the server's HTML. */}
      <LiveFields className="flex flex-col gap-5">
        {children(state.fieldErrors ?? {}, state.params ?? {})}

        {state.errorKey ? (
          <FormAlert ref={alertRef} signIn={state.errorKey === "errors.NON_AUTHENTICATED"}>
            {translateMessage(t, state.errorKey, state.params, locale)}
          </FormAlert>
        ) : null}

        <FormActions variant={actions}>
          <Button
            type="submit"
            variant={variant}
            busy={pending}
            disabled={submitDisabled}
            {...(submitIcon ? { icon: submitIcon } : {})}
          >
            {submitLabel}
          </Button>
          {secondary}
          {/* Visible only: the toast is the live region that announces it. */}
          <span
            aria-hidden={!acknowledged}
            data-testid="form-acknowledgement"
            className={cn(
              "text-positive inline-flex items-center gap-2 text-sm transition-opacity",
              acknowledged ? "opacity-100" : "opacity-0",
            )}
          >
            {acknowledged ? (
              <>
                <Icon name="check" size="1.1em" />
                {successLabel ?? t("common.saved")}
              </>
            ) : null}
          </span>
        </FormActions>
      </LiveFields>
    </form>
  );
}

/**
 * An action that failed for a reason nobody anticipated. A failure on the server
 * was reported there (`onRequestError`); the browser logs the digest that ties
 * this form to that report, and nothing of what was typed.
 */
function report(error: unknown): void {
  const digest =
    error !== null && typeof error === "object" && "digest" in error ? error.digest : null;
  log("error", "action.client.failed", { digest: digest ?? null });
}
