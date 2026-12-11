"use client";

import { useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import { Button, type ButtonProps } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import type { FormState } from "@/lib/form-action";
import { translateMessage } from "@/lib/messages";

/**
 * A one-tap form bound to a server action — a task marked done, a session
 * revoked, a device forgotten, a language chosen — that still answers before
 * the client bundle has arrived, and answers properly once it has.
 *
 * The action has the one shape every action has (`@/lib/form-action`), and
 * its answer is shown here: a refusal, a session that lapsed with a way to
 * sign in, or a field the schema refused — a one-tap form has no field to put
 * it beside, so it is the alert. Success is the page re-rendered.
 *
 * The server action goes to `useActionState` as it is, not wrapped, which is
 * what lets React post the form before hydration. Bare `<form action>`s posted
 * with no network reached the error boundary, which replaced the screen and
 * everything on it; with the bundle loaded the submit is refused in place
 * while the device is offline. A request that loses the network mid-flight
 * still reaches the boundary: that is the one case a form cannot answer for
 * itself.
 */
export function ActionForm({
  action,
  children,
  className,
  testId,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  children: ReactNode;
  className?: string;
  testId?: string | undefined;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const [state, dispatch] = useActionState<FormState, FormData>(action, {});
  const [offline, setOffline] = useState(false);
  const alert = useRef<HTMLParagraphElement>(null);
  const refusal = offline
    ? "errors.networkUnavailable"
    : (state.errorKey ?? Object.values(state.fieldErrors ?? {})[0]);

  // Brought into view and read out, once per answer: the tap was on a button
  // that may be far from where a refusal would otherwise be noticed.
  useEffect(() => {
    if (state.errorKey || state.fieldErrors) alert.current?.focus();
  }, [state]);

  return (
    <form
      action={dispatch}
      className={className}
      data-testid={testId}
      onSubmit={(event) => {
        if (navigator.onLine) {
          setOffline(false);
          return;
        }
        event.preventDefault();
        setOffline(true);
        requestAnimationFrame(() => alert.current?.focus());
      }}
    >
      {children}
      {refusal ? (
        <FormAlert
          ref={alert}
          className="mt-2"
          signIn={!offline && refusal === "errors.NON_AUTHENTICATED"}
        >
          {translateMessage(t, refusal, offline ? undefined : state.params, locale)}
        </FormAlert>
      ) : null}
    </form>
  );
}

/**
 * A submit that shows it is pending.
 *
 * `useFormStatus` reads the enclosing form's state, so the button spins from
 * the tap until the action answers — a bare submit stayed still for the whole
 * round trip and read as a tap that did nothing.
 */
export function PendingSubmit(props: Omit<ButtonProps, "type" | "busy">) {
  const { pending } = useFormStatus();
  return <Button type="submit" busy={pending} {...props} />;
}
