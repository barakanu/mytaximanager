import Link from "next/link";
import { useTranslations } from "next-intl";
import type { Role } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { cn } from "@/lib/cn";
import { Icon } from "@/components/ui/icon";
import {
  type Destination,
  type Place,
  SETTINGS,
  SETTINGS_ICON,
} from "@/components/navigation/destinations";
import { initials } from "@/components/navigation/marks";
import { placeTone } from "@/components/navigation/place-tone";

/**
 * A screen as a line under its place, in the rail or in the phone's menu.
 *
 * The glyph is the place's, drawn once beside its name: twelve icons down a
 * rail were twelve small pictures to tell apart before a word was read. A line
 * is compact under a mouse and 44 pixels under a finger; the menu is always a
 * finger's.
 */
export function NavLink({
  item,
  current,
  variant,
  wash,
}: {
  item: Destination;
  current: boolean;
  variant: "rail" | "sheet";
  /** The open place's wash, behind its current screen in the rail. */
  wash?: string | undefined;
}) {
  const t = useTranslations("nav");
  return (
    <Link
      href={item.href}
      aria-current={current ? "page" : undefined}
      className={cn(
        "rounded-control flex items-center text-sm transition-colors",
        variant === "rail"
          ? // The rail is shown on a tablet held in the hand as well as on a desk.
            "min-h-8 py-1 pr-3 pl-10 pointer-coarse:min-h-11"
          : "min-h-12 px-3",
        current
          ? cn("text-ink font-medium", variant === "rail" && wash ? wash : "bg-fill-strong")
          : "text-ink-muted hover:bg-fill hover:text-ink",
      )}
    >
      <span className="line-clamp-2">{t(item.labelKey)}</span>
    </Link>
  );
}

/**
 * A place's name over its screens: its glyph, its name, marked while one of
 * its screens is open. In the rail it is a link to the place's first screen —
 * on a short window the only way into a place folded to its name — the way a
 * tab in the phone's bar is.
 */
export function PlaceHeading({
  place,
  current,
  className,
  link = false,
}: {
  place: Place;
  current: boolean;
  className?: string;
  link?: boolean;
}) {
  const t = useTranslations("nav");
  const content = (
    <>
      <Icon
        name={place.icon}
        size="1.25rem"
        className={current ? placeTone(place.titleKey).ink : undefined}
      />
      {t(place.titleKey)}
    </>
  );
  const look = cn(
    "flex items-center gap-3 px-3 text-sm font-semibold",
    current ? "text-ink" : "text-ink-muted",
    className,
  );
  return link ? (
    <Link
      href={place.items[0]!.href}
      className={cn(
        look,
        "rounded-control hover:text-ink min-h-8 transition-colors pointer-coarse:min-h-11",
      )}
    >
      {content}
    </Link>
  ) : (
    <p className={look}>{content}</p>
  );
}

/** The settings, at the foot of the rail and of the menu: a hub, not a place. */
export function SettingsLink({ current }: { current: boolean }) {
  const t = useTranslations("nav");
  return (
    <Link
      href={SETTINGS.href}
      aria-current={current ? "page" : undefined}
      className={cn(
        "rounded-control flex min-h-10 items-center gap-3 px-3 text-sm transition-colors pointer-coarse:min-h-12",
        current
          ? "bg-fill-strong text-ink font-medium"
          : "text-ink-muted hover:bg-fill hover:text-ink",
      )}
    >
      <Icon name={SETTINGS_ICON} size="1.25rem" />
      {t(SETTINGS.labelKey)}
    </Link>
  );
}

/** Who is signed in: their initials on a disc, their name, their role. */
export function Avatar({
  user,
  size = "sm",
}: {
  /** The fleet the session works in, read under the role: whose books these are. */
  user: { name: string; role: Role; fleet?: string };
  size?: "sm" | "md";
}) {
  const t = useTranslations();
  return (
    <span className="flex min-w-0 items-center gap-3">
      <span
        aria-hidden
        className={cn(
          "bg-fill-strong text-ink inline-flex shrink-0 items-center justify-center rounded-full text-xs font-semibold",
          size === "sm" ? "size-8" : "size-9",
        )}
      >
        {initials(user.name)}
      </span>
      <span className="min-w-0">
        <span className="text-ink block truncate text-sm font-medium">{user.name}</span>
        <span className="text-ink-faint block truncate text-xs" data-testid="avatar-fleet">
          {user.fleet
            ? t("nav.roleInFleet", { role: enumLabel(t, "role", user.role), fleet: user.fleet })
            : enumLabel(t, "role", user.role)}
        </span>
      </span>
    </span>
  );
}
