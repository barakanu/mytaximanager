"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { Role } from "@mtm/domain";
import { cn } from "@/lib/cn";
import { Icon } from "@/components/ui/icon";
import {
  SETTINGS,
  type Place,
  currentPlace,
  isCurrent,
  placesFor,
} from "@/components/navigation/destinations";
import { CURRENT_TAB, OTHER_TAB } from "@/components/navigation/marks";
import { placeTone } from "@/components/navigation/place-tone";
import { Avatar, NavLink, PlaceHeading, SettingsLink } from "@/components/navigation/nav-link";
import { NavigationSheet } from "@/components/navigation/navigation-sheet";

/**
 * Getting around.
 *
 * On a wide screen a permanent rail, because there is room for it and a manager
 * comparing two reports should not have to remember where the other one was:
 * the four places, each with its screens under it. On a phone the bar holds
 * the four places and the menu; a place's other screens are in its title row
 * (`PlaceTitle`), and the menu holds the same map as the rail.
 */
export function AppNavigation({
  role,
  user,
  standing,
  signOut,
}: {
  role: Role;
  /** Where the subscription stands, in a few words, for a manager; null for a partner. */
  standing?: string | null;
  user: { name: string; role: Role; fleet?: string };
  /** The sign-out action, rendered in the rail's foot and inside the phone's menu. */
  signOut: ReactNode;
}) {
  const app = useTranslations("app");
  const pathname = usePathname();
  const places = placesFor(role);
  const here = currentPlace(role, pathname);

  return (
    <>
      <nav
        aria-label={app("name")}
        // The page's own paper, with a rule down its edge: the rail is the
        // book's margin, not a panel laid over it.
        className="bg-surface-0 sticky top-0 hidden h-dvh md:flex md:flex-col"
      >
        <div className="flex flex-col gap-1 px-6 pt-6 pb-6">
          <p className="text-ink flex items-center gap-3">
            <Stamp />
            <span className="text-lg font-semibold">{app("name")}</span>
          </p>
          {/* Whose books these are, and — for whoever pays — how long writing
              stays open: the commercial state of the fleet, on every screen,
              without a banner. */}
          {user.fleet ? (
            <Link
              href="/settings/fleets"
              className="text-ink-muted hover:text-ink truncate pl-11 text-sm"
              data-testid="rail-fleet"
            >
              {user.fleet}
            </Link>
          ) : null}
          {standing ? (
            <Link
              href="/billing"
              className="text-ink-faint hover:text-ink truncate pl-11 text-xs"
              data-testid="rail-standing"
            >
              {standing}
            </Link>
          ) : null}
        </div>

        {/* Sixteen screens are taller than a laptop: at 1366 × 768 the whole
            of the reports sat below the fold of an inner scroll, marked by a
            shadow nobody reads as "more". Where the window is short, a place
            not open folds to its name, which leads to its first screen; the
            open place keeps its screens. A window tall enough shows the whole
            map. The scroll stays for a window shorter still. */}
        <div className="rail-scroll flex-1 overflow-y-auto px-3">
          {places.map((place) => (
            <div key={place.titleKey} className="mb-4">
              <PlaceHeading place={place} current={place === here} className="pb-1" link />
              <ul
                className={cn(
                  "flex-col gap-1",
                  place === here ? "flex" : "hidden [@media(min-height:62rem)]:flex",
                )}
              >
                {place.items.map((item) => (
                  <li key={item.href}>
                    <NavLink
                      item={item}
                      current={isCurrent(pathname, item.href)}
                      variant="rail"
                      wash={place === here ? placeTone(place.titleKey).wash : undefined}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="p-3 pt-4">
          <SettingsLink current={isCurrent(pathname, SETTINGS.href)} />
          <div className="px-3 py-2">
            <Avatar user={user} />
          </div>
          {signOut}
        </div>
      </nav>

      <nav
        aria-label={app("name")}
        // `pb` carries the home-indicator inset so the labels are not sitting
        // under the gesture bar on a modern phone.
        className={cn(
          "border-line fixed inset-x-0 bottom-0 z-(--z-nav) grid grid-cols-5 border-t",
          // Opaque, not blurred: a blurred fixed layer is what stutters while
          // a modest phone scrolls a long list under it.
          "bg-surface-0 md:hidden",
          "pb-[var(--safe-bottom)]",
        )}
      >
        {places.map((place) => (
          <BarLink key={place.titleKey} place={place} current={place === here} />
        ))}
        <NavigationSheet role={role} user={user} signOut={signOut} />
      </nav>
    </>
  );
}

/**
 * A place in the phone's bar. It leads to the place's first screen; while
 * any of its screens is open it is the current tab, and a tap on it there
 * goes back to that first screen, as a tab bar's tab goes back to its root.
 */
function BarLink({ place, current }: { place: Place; current: boolean }) {
  const t = useTranslations("nav");
  return (
    <Link
      href={place.items[0]!.href}
      aria-current={current ? "page" : undefined}
      className={cn(
        // 12px at the smallest, in the stronger of the two quiet inks: these
        // labels are read at arm's length, outdoors, by someone mid-task.
        "relative flex min-h-16 flex-col items-center justify-center gap-1 px-1 text-center text-xs transition-colors",
        current ? CURRENT_TAB : OTHER_TAB,
      )}
    >
      <Icon
        name={place.icon}
        size="1.5rem"
        className={current ? placeTone(place.titleKey).ink : undefined}
      />
      <span className="line-clamp-1">{t(place.titleKey)}</span>
    </Link>
  );
}

/**
 * The application's mark: a charcoal disc with the motorcycle in it, and a
 * soft cab-yellow ring — the filled accent stays the primary action's.
 *
 * Called `Stamp`, not `Mark`: a row's round number cell is already `Mark`
 * (`domain/row-parts.tsx`), and two exports of one name were one import away
 * from the wrong one.
 */
export function Stamp({ size = "md" }: { size?: "md" | "lg" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "bg-ink text-surface-0 ring-accent/35 inline-flex shrink-0 items-center justify-center rounded-full ring-2",
        size === "lg" ? "size-14" : "size-8",
      )}
    >
      <Icon name="fleet" size={size === "lg" ? "2rem" : "1.2rem"} />
    </span>
  );
}
