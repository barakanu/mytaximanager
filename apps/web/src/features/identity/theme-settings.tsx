import "server-only";

import { cookies } from "next/headers";
import { getTranslations } from "next-intl/server";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { THEME_COOKIE, parseThemePreference } from "@/lib/theme";
import { ThemeChoice } from "@/components/theme/theme-choice";

/**
 * The settings card for this device's theme, opened on the choice already made.
 *
 * `id` and `className` are the settings page's: its index links to the card,
 * and every card there stops short of the sticky header alike.
 */
export async function ThemeSettings({ id, className }: { id?: string; className?: string }) {
  const t = await getTranslations("settings");
  const current = parseThemePreference((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <Card id={id} className={className}>
      <CardHeader title={t("appearance")} description={t("appearanceHelp")} />
      <CardBody>
        <ThemeChoice current={current} />
      </CardBody>
    </Card>
  );
}
