import type { SVGProps } from "react";
import { cn } from "@/lib/cn";

/**
 * The application's icons.
 *
 * One free set, Lucide, and nothing drawn by hand beside it: a glyph from
 * another hand in the middle of the set is the one a reader stops on. Every
 * glyph is a 24-unit stroke drawing in `currentColor`, so an icon inherits the
 * colour and the size of the text it sits beside. The drawings themselves are
 * Lucide's data, rendered once per page by `icon-sprite.tsx`; this module is
 * the names and the one element that shows one.
 */

export type IconName =
  | "today"
  | "expenses"
  | "fleet"
  | "drivers"
  | "dashboard"
  | "performance"
  | "profitability"
  | "capital"
  | "cashbook"
  | "debts"
  | "settings"
  | "signOut"
  | "chevronDown"
  | "chevronLeft"
  | "chevronRight"
  | "arrowUp"
  | "arrowDown"
  | "plus"
  | "check"
  | "alert"
  | "camera"
  | "download"
  | "close"
  | "offline"
  | "sync"
  | "open"
  | "trash"
  | "edit"
  | "info"
  | "calendar"
  | "undo"
  | "menu"
  | "phone"
  | "archive"
  | "sun"
  | "moon"
  | "device"
  | "file"
  | "search"
  | "eye"
  | "eyeOff"
  | "users"
  | "tasks"
  | "week"
  | "copy"
  | "print"
  | "logbook";

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "name"> {
  name: IconName;
  /** Any CSS length. Defaults to `1.25em`, so it scales with its label. */
  size?: string | number;
}

/** The id a glyph is defined under in `IconSprite` (`icon-sprite.tsx`). */
export function symbolId(name: IconName): string {
  return `mtm-icon-${name}`;
}

export function Icon({ name, size = "1.25em", className, ...props }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      // A step lighter than the set's own 2: beside a label at text size the
      // stroke then weighs what a medium letter weighs, not a bold one.
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      // Decorative by default: an icon that repeats its own label is noise in a
      // screen reader. Pass `aria-label` (and `role="img"`) when it stands alone.
      aria-hidden={props["aria-label"] === undefined ? true : undefined}
      focusable={false}
      className={cn("shrink-0", className)}
      {...props}
    >
      {/* The paths live once, in the sprite; stroke and fill inherit from here. */}
      <use href={`#${symbolId(name)}`} />
    </svg>
  );
}
