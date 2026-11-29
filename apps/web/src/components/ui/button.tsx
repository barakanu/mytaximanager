import type { ComponentProps, ReactNode } from "react";
import Link from "next/link";
import type { Route } from "next";
import { cn } from "@/lib/cn";
import { Icon, type IconName } from "@/components/ui/icon";

/**
 * Every action in the application, and the only place their weights are set.
 *
 * Four variants, in descending order of how much they invite a tap. The
 * ordering matters more than the colours: a screen where the irreversible
 * action looks exactly like the safe one is a screen that will eventually be
 * mis-tapped, and this application has an append-only journal precisely
 * because mis-taps happen.
 */

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";

const VARIANTS: Record<Variant, string> = {
  // The accent: the one filled colour on a screen, for the one thing it is for.
  primary: "bg-accent text-accent-ink hover:bg-accent-strong active:bg-accent-strong",
  // A neutral fill and no frame: found by its ground and its words, and a
  // step quieter than the primary beside it.
  secondary: "bg-fill text-ink hover:bg-fill-strong active:bg-fill-strong",
  ghost: "text-ink-muted hover:bg-fill hover:text-ink active:bg-fill-strong",
  // A red word on a red wash rather than a solid red block: a destructive
  // action should be recognisable without being the brightest thing on the
  // screen, which is what a solid red button ends up being.
  danger: "bg-critical-soft text-critical hover:bg-fill-strong active:bg-fill-strong",
};

const SIZES: Record<Size, string> = {
  // Touch targets stay at least 44px tall from `md` up: the primary user works
  // one-handed, outdoors, often in a hurry. `sm` is for controls that sit
  // inside a row of text and are never the main thing on the screen — compact
  // under a mouse, and 44px as soon as the pointer is a finger.
  sm: "min-h-9 pointer-coarse:min-h-11 pointer-coarse:min-w-11 gap-2 px-3 text-sm",
  md: "min-h-11 gap-2 px-4 text-base",
  lg: "min-h-12 gap-2 px-6 text-base",
};

const BASE = cn(
  "relative inline-flex items-center justify-center rounded-control font-medium",
  // A press answers at once: the colour, and the control giving a little
  // under the finger. Both gone for a reader who asks for less motion.
  "transition-[background-color,color,scale] duration-150 select-none active:scale-[0.98]",
  // A held control is drawn in the quiet ink on the pressed surface rather
  // than faded: at 45 % opacity a manager in the sun could not read which
  // action was held, only that something was. `busy` uses the same look, so
  // a saving button stays legible under its spinner.
  "disabled:pointer-events-none disabled:bg-surface-3 disabled:text-ink-faint",
  "aria-disabled:pointer-events-none aria-disabled:bg-surface-3 aria-disabled:text-ink-faint",
);

interface Shared {
  variant?: Variant | undefined;
  size?: Size;
  /** Drawn before the label, at the label's own size. */
  icon?: IconName;
  /** Drawn after the label. For a disclosure chevron or an outbound arrow. */
  trailingIcon?: IconName;
  /** Fills its container. The default on a phone for a form's submit. */
  block?: boolean;
}

export interface ButtonProps extends ComponentProps<"button">, Shared {
  /** Replaces the icon with a spinner and blocks the control. */
  busy?: boolean;
}

export function Button({
  variant = "primary",
  size = "md",
  icon,
  trailingIcon,
  block = false,
  busy = false,
  className,
  type = "button",
  children,
  disabled,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || busy}
      // Announced rather than only shown: a spinner is invisible to a reader
      // who is being read the page.
      aria-busy={busy || undefined}
      className={cn(BASE, VARIANTS[variant], SIZES[size], block && "w-full", className)}
      {...props}
    >
      {busy ? <Spinner /> : icon ? <Icon name={icon} size="1.15em" /> : null}
      {children}
      {trailingIcon ? <Icon name={trailingIcon} size="1.15em" /> : null}
    </button>
  );
}

/**
 * A link that carries a button's weight.
 *
 * Separate from `Button` rather than a `render as` prop, because the thing that
 * goes wrong otherwise is an anchor wrapped around a button: two focus stops,
 * two roles, and a keyboard user who activates the wrong one.
 */
export interface ButtonLinkProps
  extends Omit<ComponentProps<typeof Link>, "href" | "children">, Shared {
  href: Route;
  children?: ReactNode;
}

export function ButtonLink({
  href,
  variant = "secondary",
  size = "md",
  icon,
  trailingIcon,
  block = false,
  className,
  children,
  ...props
}: ButtonLinkProps) {
  return (
    <Link
      href={href}
      className={cn(BASE, VARIANTS[variant], SIZES[size], block && "w-full", className)}
      {...props}
    >
      {icon ? <Icon name={icon} size="1.15em" /> : null}
      {children}
      {trailingIcon ? <Icon name={trailingIcon} size="1.15em" /> : null}
    </Link>
  );
}

/**
 * The look, for an anchor that cannot be a `Link` or a `Button`: the offline
 * page's way back to the day, which has to be a hard navigation so the service
 * worker answers it; a file the browser opens in another tab through an API
 * route, which the router must neither prefetch — every prefetch would mint a
 * signed link — nor render. Everything else uses `Button` or `ButtonLink`.
 */
export function buttonClass({
  variant = "secondary",
  size = "md",
  block = false,
}: Pick<Shared, "variant" | "size" | "block"> = {}): string {
  return cn(BASE, VARIANTS[variant], SIZES[size], block && "w-full");
}

function Spinner() {
  return (
    <span
      aria-hidden
      className="size-[1.15em] animate-spin rounded-full border-2 border-current border-t-transparent"
    />
  );
}
