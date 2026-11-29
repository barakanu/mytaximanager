"use client";

import { type ComponentProps, useState } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { Icon } from "@/components/ui/icon";
import { CONTROL } from "@/components/ui/field";

/**
 * A password, with a way to look at it.
 *
 * A password typed on a phone's keyboard, outdoors, is mistyped often enough
 * that "wrong password" mostly means "one wrong letter"; masked, the only way
 * to find it is to type the whole thing again. The toggle sits inside the
 * field — a 44px square at its end, so a thumb reaches it — and says what it
 * does rather than what it shows: an eye alone tells a screen reader nothing.
 * The field stays masked until asked, on every render: a page reload does not
 * remember that a password was shown.
 *
 * In its own module because it is the one control in `field.tsx` that holds
 * state, and it made every input a client component for the three server
 * pages that only wanted a plain one.
 */
export function PasswordInput({ className, ...props }: Omit<ComponentProps<"input">, "type">) {
  const t = useTranslations("auth");
  const [shown, setShown] = useState(false);
  return (
    <span className="relative block">
      <input
        type={shown ? "text" : "password"}
        className={cn(CONTROL, "pr-12", className)}
        {...props}
      />
      <button
        type="button"
        aria-pressed={shown}
        aria-label={shown ? t("hidePassword") : t("showPassword")}
        onClick={() => setShown((value) => !value)}
        className={cn(
          "text-ink-faint hover:text-ink absolute inset-y-0 right-0 inline-flex w-11 items-center justify-center",
          "rounded-control focus-visible:ring-accent transition-colors focus-visible:ring-2 focus-visible:outline-none",
        )}
      >
        <Icon name={shown ? "eyeOff" : "eye"} size="1.2rem" />
      </button>
    </span>
  );
}
