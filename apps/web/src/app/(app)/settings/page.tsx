import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { isFleetManager } from "@mtm/domain";
import { isPlatformOperator } from "@mtm/services";
import { requireUser } from "@/lib/session";
import { Icon } from "@/components/ui/icon";
import { Page, PageHeader } from "@/components/ui/page";
import {
  SETTINGS_GROUPS,
  type SettingsSection,
  sectionsForManager,
} from "@/features/settings/sections";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("settings");
  return { title: t("title") };
}

/**
 * The settings map: one line per subject, not one scroll of every control.
 *
 * A table of contents in three grouped lists — the fleet, the reader's own
 * account, help — each subject's name and the one sentence saying what its
 * page holds, a row each, the way the rail lists destinations. One list of
 * fourteen rows went from the fleet's settings to the reader's own and back
 * twice. A partner, who sets nothing of the fleet's, reads the last two.
 *
 * The title alone above the lists: a sentence listing them again above was
 * the map read out twice.
 */
export default async function SettingsHubPage() {
  const user = await requireUser();
  const t = await getTranslations("settings");
  const sections: readonly SettingsSection[] = [
    ...sectionsForManager(isFleetManager(user.role)),
    // The platform's own console, for whoever runs it: the one way in that
    // does not need its address typed.
    ...((await isPlatformOperator(user.id))
      ? [
          {
            href: "/admin" as const,
            titleKey: "platformConsole" as const,
            descriptionKey: "platformConsoleHelp" as const,
            group: "account" as const,
          },
        ]
      : []),
  ];

  return (
    <Page width="narrow">
      <PageHeader title={t("title")} />

      <nav className="flex flex-col gap-6" data-testid="settings-index" aria-label={t("index")}>
        {SETTINGS_GROUPS.map((group) => {
          const rows = sections.filter((section) => section.group === group.key);
          if (rows.length === 0) return null;
          return (
            <section key={group.key} className="flex flex-col gap-2">
              <h2 className="text-ink-muted px-1 text-sm font-medium">{t(group.titleKey)}</h2>
              <ul
                className="rounded-panel bg-surface-1 divide-line flex flex-col divide-y overflow-hidden"
                aria-label={t(group.titleKey)}
              >
                {rows.map((section) => (
                  <li key={section.href}>
                    <Link
                      href={section.href}
                      // The whole row of the grouped list, its highlight to the
                      // list's own edges.
                      className="hover:bg-fill focus-visible:ring-accent-strong flex min-h-14 items-center gap-4 rounded-[inherit] px-4 py-3 transition-colors focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="text-ink block text-base font-medium">
                          {t(section.titleKey)}
                        </span>
                        <span className="text-ink-faint mt-1 block text-sm">
                          {t(section.descriptionKey)}
                        </span>
                      </span>
                      <Icon name="chevronRight" size="1.1em" className="text-ink-faint shrink-0" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </nav>
    </Page>
  );
}
