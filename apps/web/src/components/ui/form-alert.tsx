import { forwardRef, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { Icon } from "@/components/ui/icon";
import { TextLink } from "@/components/ui/text-link";

/**
 * A form's refusal, in one place.
 *
 * Five forms drew this paragraph by hand — the record form, sign-in, unlock,
 * the two password forms — and the one that lost its `tabIndex` was the one
 * whose refusal a phone's keyboard covered. It is a paragraph a form can move
 * focus to (`tabIndex={-1}`, a ref), announced as an alert, and it offers the
 * way to sign in beside a refusal that says the session lapsed, so what was
 * typed is not lost to a redirect.
 */
export const FormAlert = forwardRef<
  HTMLParagraphElement,
  {
    children: ReactNode;
    /** The session lapsed: offer sign-in beside the sentence. */
    signIn?: boolean;
    className?: string;
    testId?: string;
  }
>(function FormAlert({ children, signIn = false, className, testId }, ref) {
  const t = useTranslations("auth");
  return (
    <p
      ref={ref}
      role="alert"
      tabIndex={-1}
      data-testid={testId}
      className={cn(
        "rounded-control bg-critical-soft text-critical flex items-start gap-3 px-4 py-3 text-sm outline-none",
        className,
      )}
    >
      <Icon name="alert" size="1.25rem" className="shrink-0" />
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
        {children}
        {signIn ? (
          <TextLink href="/sign-in" tone="quiet" className="text-critical">
            {t("signIn")}
          </TextLink>
        ) : null}
      </span>
    </p>
  );
});
