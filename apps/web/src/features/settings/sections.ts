import type { Route } from "next";
import type { NamespaceKey } from "@mtm/platform/i18n";

/**
 * The settings area, split into one job per page.
 *
 * A single scrolling column of every control was how a manager looking for
 * "open an account" scrolled past language, theme, the unlock code and the
 * closing form first. Each destination below is one subject, and the hub is
 * the map. Every page leads back to the hub; there is no strip of siblings,
 * because the hub is one tap away and the strip was a second navigation on a
 * screen that already has one. The map is three lists under headings — the
 * fleet, the reader's own account, help — since fourteen rows in one list
 * alternated between the fleet's settings and the reader's own.
 */

export interface SettingsSection {
  readonly href: Route;
  /** Key under `settings`. */
  readonly titleKey: NamespaceKey<"settings">;
  /** Key under `settings` for the one-sentence explanation on the hub. */
  readonly descriptionKey: NamespaceKey<"settings">;
  /** Which heading of the hub it sits under. */
  readonly group: SettingsGroup;
  /** Only fleet managers see these. */
  readonly managersOnly?: boolean;
}

/** The fleet's own settings, the reader's account, and help with what is kept. */
export type SettingsGroup = "fleet" | "account" | "help";

const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  // The fleet: how its books are set, who opens them, what it pays.
  {
    href: "/settings/setup",
    titleKey: "setup",
    descriptionKey: "setupHelp",
    group: "fleet",
    managersOnly: true,
  },
  {
    href: "/settings/fleet",
    titleKey: "fleetProfile",
    descriptionKey: "fleetProfileHelp",
    group: "fleet",
    managersOnly: true,
  },
  {
    href: "/settings/operation",
    titleKey: "operation",
    descriptionKey: "operationHelp",
    group: "fleet",
    managersOnly: true,
  },
  {
    href: "/settings/alerts",
    titleKey: "alerts",
    descriptionKey: "alertsHelp",
    group: "fleet",
    managersOnly: true,
  },
  {
    href: "/settings/accounts",
    titleKey: "accounts",
    descriptionKey: "accountsHelp",
    group: "fleet",
    managersOnly: true,
  },
  {
    href: "/settings/activity",
    titleKey: "activity",
    descriptionKey: "activityHelp",
    group: "fleet",
    managersOnly: true,
  },
  {
    href: "/billing",
    titleKey: "billing",
    descriptionKey: "billingHelp",
    group: "fleet",
    managersOnly: true,
  },
  // The reader's own account, whichever fleet it opens.
  {
    href: "/settings/profile",
    titleKey: "profile",
    descriptionKey: "profilePageHelp",
    group: "account",
  },
  {
    href: "/settings/security",
    titleKey: "security",
    descriptionKey: "securityPageHelp",
    group: "account",
  },
  {
    href: "/settings/notifications",
    titleKey: "notificationsPage",
    descriptionKey: "notificationsPageHelp",
    group: "account",
  },
  {
    href: "/notices",
    titleKey: "notices",
    descriptionKey: "noticesHelp",
    group: "account",
  },
  {
    href: "/settings/fleets",
    titleKey: "fleets",
    descriptionKey: "fleetsHelp",
    group: "account",
  },
  {
    href: "/help",
    titleKey: "help",
    descriptionKey: "helpHelp",
    group: "help",
  },
  // Outside the application's shell, and reached from the sign-in screen as
  // well: what is kept about a person, and what they may ask for.
  {
    href: "/privacy",
    titleKey: "privacy",
    descriptionKey: "privacyHelp",
    group: "help",
  },
];

/** The hub's groups, in the order it lists them, each with its heading's key under `settings`. */
export const SETTINGS_GROUPS = [
  { key: "fleet", titleKey: "groupFleet" },
  { key: "account", titleKey: "groupAccount" },
  { key: "help", titleKey: "groupHelp" },
] as const satisfies readonly { key: SettingsGroup; titleKey: NamespaceKey<"settings"> }[];

export function sectionsForManager(manages: boolean): readonly SettingsSection[] {
  return SETTINGS_SECTIONS.filter((section) => manages || !section.managersOnly);
}
