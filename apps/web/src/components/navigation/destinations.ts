import type { Route } from "next";
import { isFleetManager, type Role } from "@mtm/domain";
import type { NamespaceKey } from "@mtm/platform/i18n";
import type { IconName } from "@/components/ui/icon";

/**
 * Where the application can go, and who is allowed there.
 *
 * Four places, each named for what is done there rather than for a report:
 * the day (the takings, recorded and read), the money (what the accounts
 * hold, what was spent, what is owed both ways, the partners' capital, and
 * the closing that freezes the books), the fleet (the motorcycles, the people
 * who ride them, what is to be done for either and what happened to them),
 * and the reports (what it all adds up to, by week, by month, by motorcycle).
 * A manager records first and reads second; a remote partner reads first and
 * finds the day, read-only, last. Sixteen destinations in five groups were a
 * map to learn; four places are a habit.
 *
 * One list, shared by the rail, the phone's bottom bar, its menu and the
 * title row of a place's screens, so a destination cannot exist in one and be
 * unreachable in another.
 */

export interface Destination {
  readonly href: Route;
  /** Key under `nav`: the screen's name in the rail, the menu and its place's title row. */
  readonly labelKey: NamespaceKey<"nav">;
}

export interface Place {
  /** Key under `nav`: the place's name in the bar, the rail and the menu. */
  readonly titleKey: NamespaceKey<"nav">;
  readonly icon: IconName;
  /** The place's screens, in the order its title row and the rail list them. The first is where the bar leads. */
  readonly items: readonly Destination[];
}

const TODAY: Destination = { href: "/today", labelKey: "today" };
const CASHBOOK: Destination = { href: "/cashbook", labelKey: "cashbook" };
const EXPENSES: Destination = { href: "/expenses", labelKey: "expenses" };
const DEBTS: Destination = { href: "/debts", labelKey: "debts" };
const CAPITAL: Destination = { href: "/capital", labelKey: "capital" };
/** The closing of the books: read by everyone, done by the manager, once a month or so. */
const CLOSING: Destination = { href: "/closing", labelKey: "closing" };
const FLEET: Destination = { href: "/fleet", labelKey: "fleet" };
const DRIVERS: Destination = { href: "/drivers", labelKey: "drivers" };
/** The to-do list: read by everyone, written by the manager. */
const TASKS: Destination = { href: "/tasks", labelKey: "tasks" };
/** What happened, in words: the notes the figures cannot hold. */
const LOGBOOK: Destination = { href: "/logbook", labelKey: "logbook" };
const DASHBOARD: Destination = { href: "/dashboard", labelKey: "dashboard" };
const WEEK: Destination = { href: "/week", labelKey: "week" };
const STATEMENT: Destination = { href: "/statement", labelKey: "statement" };
const PERFORMANCE: Destination = { href: "/performance", labelKey: "performance" };
const PROFITABILITY: Destination = { href: "/profitability", labelKey: "profitability" };

const DAY: Place = { titleKey: "dailySection", icon: "today", items: [TODAY] };
const MONEY: Place = {
  titleKey: "moneySection",
  icon: "capital",
  items: [CASHBOOK, EXPENSES, DEBTS, CAPITAL, CLOSING],
};
const FLEET_PLACE: Place = {
  titleKey: "fleetSection",
  icon: "fleet",
  items: [FLEET, DRIVERS, TASKS, LOGBOOK],
};
// The overview first: it is what a partner opens the application for, and
// what the week, the month and the two analyses each take a closer look at.
const REPORTS: Place = {
  titleKey: "reportsSection",
  icon: "performance",
  items: [DASHBOARD, WEEK, STATEMENT, PERFORMANCE, PROFITABILITY],
};

/**
 * The menu's own glyph. Never a place's: the menu used to wear the
 * dashboard's, and on a bar the two sat side by side looking identical.
 */
export const MENU_ICON: IconName = "menu";

/** The settings hub, which also holds the accounts a manager opens. */
export const SETTINGS: Destination = { href: "/settings", labelKey: "settings" };
export const SETTINGS_ICON: IconName = "settings";

/** The four places, in the order this role reaches for them: the bar's, the rail's, the menu's. */
export function placesFor(role: Role): readonly Place[] {
  return isFleetManager(role)
    ? [DAY, MONEY, FLEET_PLACE, REPORTS]
    : [REPORTS, MONEY, FLEET_PLACE, DAY];
}

export function destinationsFor(role: Role): readonly Destination[] {
  return [...placesFor(role).flatMap((place) => place.items), SETTINGS];
}

/** True when `pathname` is this destination or something nested under it. */
export function isCurrent(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * A record's page sits outside the list it belongs to — a takings slip is
 * read from the day, a contribution from the capital — so its path is mapped
 * to that screen by its prefix.
 */
const RECORD_HOMES: readonly { readonly prefix: string; readonly href: Route }[] = [
  { prefix: "/revenues/", href: TODAY.href },
  { prefix: "/contributions/", href: CAPITAL.href },
  { prefix: "/payouts/", href: CAPITAL.href },
  { prefix: "/sales/", href: FLEET.href },
  { prefix: "/repayments/", href: DEBTS.href },
  { prefix: "/transfers/", href: CASHBOOK.href },
  { prefix: "/cash-counts/", href: CASHBOOK.href },
];

/** The destination a path belongs to: itself, the list it is nested under, or a record's home. */
function currentDestination(role: Role, pathname: string): Destination | null {
  const listed = destinationsFor(role).find((item) => isCurrent(pathname, item.href));
  if (listed) return listed;
  const home = RECORD_HOMES.find((item) => pathname.startsWith(item.prefix))?.href;
  return home ? (destinationsFor(role).find((item) => item.href === home) ?? null) : null;
}

/** The label key of the destination a path belongs to, for the phone's header. */
export function currentLabelKey(role: Role, pathname: string): NamespaceKey<"nav"> | null {
  return currentDestination(role, pathname)?.labelKey ?? null;
}

/** The place a path belongs to, for the bar's current tab; the settings belong to none. */
export function currentPlace(role: Role, pathname: string): Place | null {
  const destination = currentDestination(role, pathname);
  if (!destination) return null;
  return placesFor(role).find((place) => place.items.includes(destination)) ?? null;
}
