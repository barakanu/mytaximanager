import type { ComponentProps, ReactNode } from "react";
import { useId } from "react";
import { cn } from "@/lib/cn";
import { Icon } from "@/components/ui/icon";

/**
 * Form controls.
 *
 * One rule holds this file together: a control is never alone. It always has a
 * `label` bound to it by id, and when it is wrong it always carries both
 * `aria-invalid` and an `aria-describedby` pointing at the sentence that says
 * why. Colour is never the message — a red ring nobody can see is not an error
 * report.
 *
 * No `"use client"`: nothing here holds state (`useId` works on the server),
 * so a plain GET form on a server page — the day navigator, the period
 * picker — costs no hydration. The password field, which does hold state,
 * lives in `password-input.tsx`.
 */

export const CONTROL = cn(
  // 16px and 44px whatever the container sets: inside a `text-sm` card a field
  // came out 40px tall, and below 16px a phone's browser zooms in on focus.
  "w-full min-h-11 rounded-control bg-surface-1 px-3 py-2 text-base text-ink",
  "ring-1 ring-line-strong transition-shadow",
  // Full quiet ink, not a faded one: at 70% the placeholder fell under 4.5:1.
  "placeholder:text-ink-faint",
  "focus:ring-2 focus:ring-accent focus:outline-none",
  "disabled:opacity-50",
  "aria-[invalid=true]:ring-critical",
  // A date input's own picker button is drawn by the browser in its own colour;
  // inverting it is the only way to make it visible on a dark control — and
  // the way to lose it on a light one.
  "dark:[&::-webkit-calendar-picker-indicator]:invert-[0.8]",
);

/** What `render` receives: everything the control needs to be described. */
export interface ControlProps {
  readonly id: string;
  readonly "aria-describedby": string | undefined;
  readonly "aria-invalid": true | undefined;
}

/**
 * The sentence under a control. A refusal is announced (`role="alert"`) —
 * once, here, beside the field: the form's own alert says the form was
 * refused, this says which field and why.
 */
function Message({
  id,
  hint,
  error,
  className,
}: {
  id: string;
  hint: ReactNode;
  error: ReactNode;
  /** Where the message sits under a control that is not full width. */
  className?: string;
}): React.ReactElement | null {
  if (error) {
    return (
      <p
        id={id}
        role="alert"
        className={cn("text-critical flex items-start gap-2 text-xs", className)}
      >
        <Icon name="alert" size="1.1em" className="mt-px" />
        <span>{error}</span>
      </p>
    );
  }
  if (hint) {
    return (
      <p id={id} className={cn("text-ink-faint text-xs", className)}>
        {hint}
      </p>
    );
  }
  return null;
}

/**
 * A labelled control.
 *
 * `render` is handed the id and the description wiring rather than only the id,
 * so a field cannot be described in the layout and left undescribed in the
 * accessibility tree.
 */
export function LabelledField({
  label,
  hint,
  error,
  render,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  render: (props: ControlProps) => ReactNode;
  className?: string;
}) {
  const id = useId();
  const messageId = `${id}-message`;
  const described = error || hint ? messageId : undefined;

  return (
    <div className={cn("flex min-w-0 flex-col gap-2", className)}>
      <label htmlFor={id} className="text-ink text-sm font-medium">
        {label}
      </label>
      {render({ id, "aria-describedby": described, "aria-invalid": error ? true : undefined })}
      <Message id={messageId} hint={hint} error={error} />
    </div>
  );
}

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(CONTROL, className)} {...props} />;
}

/**
 * A select that looks like one.
 *
 * `appearance-none` is needed to get a control that matches the inputs beside
 * it, and it removes the platform's own arrow — so the arrow is drawn back.
 * Without it the control is a text box that mysteriously refuses to be typed
 * in, which is how the previous version read.
 */
export function Select({ className, ...props }: ComponentProps<"select">) {
  return (
    <span className="relative block">
      <select className={cn(CONTROL, "appearance-none pr-10", className)} {...props} />
      <Icon
        name="chevronDown"
        size="1.1rem"
        className="text-ink-faint pointer-events-none absolute top-1/2 right-3 -translate-y-1/2"
      />
    </span>
  );
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cn(CONTROL, "min-h-24 resize-y", className)} {...props} />;
}

/**
 * A checkbox and its wording, as one target.
 *
 * The whole row is the label, because a 16-pixel box is not something to aim at
 * one-handed on a moving day. Wrong — an acknowledgement left unticked — it is
 * described the way every other control is: `aria-invalid`, and a sentence
 * with `role="alert"` that says so, rather than a hint that happens to be red.
 */
export function Checkbox({
  label,
  hint,
  error,
  className,
  ...props
}: ComponentProps<"input"> & { label: ReactNode; hint?: ReactNode; error?: ReactNode }) {
  const id = useId();
  const messageId = `${id}-message`;
  const described = error || hint ? messageId : undefined;
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <label
        htmlFor={id}
        className="text-ink-muted flex min-h-11 cursor-pointer items-center gap-3 text-sm"
      >
        <input
          id={id}
          type="checkbox"
          aria-describedby={described}
          aria-invalid={error ? true : undefined}
          className={cn(
            "bg-surface-1 ring-line-strong rounded-tag size-5 shrink-0 appearance-none ring-1",
            // Ticked in the ink: a box is a state, not the screen's action.
            "checked:bg-ink checked:ring-ink",
            "relative transition-colors",
            "checked:after:absolute checked:after:inset-0 checked:after:m-auto",
            "checked:after:h-2.5 checked:after:w-1.5 checked:after:rotate-45",
            "checked:after:border-surface-1 checked:after:border-r-2 checked:after:border-b-2",
            "checked:after:content-['']",
            "aria-[invalid=true]:ring-critical",
          )}
          {...props}
        />
        <span>{label}</span>
      </label>
      <Message id={messageId} hint={hint} error={error} className="pl-8" />
    </div>
  );
}

/** The two-column grid every record form uses, so they all breathe alike. */
export function FormGrid({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("grid gap-x-4 gap-y-6 sm:grid-cols-2", className)} {...props} />;
}
