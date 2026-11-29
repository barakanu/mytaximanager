"use client";

import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";
import type { Role } from "@mtm/domain";
import { cn } from "@/lib/cn";
import { Icon } from "@/components/ui/icon";
import { Sheet } from "@/components/ui/sheet";
import {
  MENU_ICON,
  SETTINGS,
  currentPlace,
  isCurrent,
  placesFor,
} from "@/components/navigation/destinations";
import { CURRENT_TAB, OTHER_TAB } from "@/components/navigation/marks";
import { Avatar, NavLink, PlaceHeading, SettingsLink } from "@/components/navigation/nav-link";

/**
 * Everything the bottom bar has no room for.
 *
 * The bar holds the four places; a place's screens are in its title row. The
 * menu is the whole map at once — every screen under its place, as the rail
 * lists them — for a jump from one place's third screen to another's, and the
 * home of the settings and of signing out. The drawer itself — the backdrop,
 * the focus trap, Escape, the scroll lock — is `Sheet`'s; this is what goes
 * in it.
 */
export function NavigationSheet({
  role,
  user,
  signOut,
}: {
  role: Role;
  user: { name: string; role: Role; fleet?: string };
  signOut: ReactNode;
}) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  // Closing on navigation: the link inside the sheet changes the route without
  // unmounting this component, so nothing else would put the sheet away.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  const places = placesFor(role);
  const here = currentPlace(role, pathname);
  // The settings belong to no place: while they are open the menu, which
  // leads to them, is the bar's current tab.
  const marked = open || isCurrent(pathname, SETTINGS.href);

  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        data-testid="nav-menu"
        className={cn(
          "relative flex min-h-16 flex-col items-center justify-center gap-1 px-1 text-xs transition-colors",
          marked ? CURRENT_TAB : OTHER_TAB,
        )}
      >
        <Icon name={MENU_ICON} size="1.5rem" />
        <span className="line-clamp-1">{t("more")}</span>
      </button>

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        label={t("more")}
        header={<Avatar user={user} size="md" />}
      >
        <div className="px-3 pt-1 pb-2">
          {places.map((place) => (
            <div key={place.titleKey} className="mb-3">
              <PlaceHeading place={place} current={place === here} className="pt-2 pb-2" />
              <ul className="grid grid-cols-2 gap-1">
                {place.items.map((item) => (
                  <li key={item.href}>
                    <NavLink item={item} current={isCurrent(pathname, item.href)} variant="sheet" />
                  </li>
                ))}
              </ul>
            </div>
          ))}

          <div className="mt-2 flex flex-col gap-1 pt-2">
            <SettingsLink current={isCurrent(pathname, SETTINGS.href)} />
            {signOut}
          </div>
        </div>
      </Sheet>
    </>
  );
}
