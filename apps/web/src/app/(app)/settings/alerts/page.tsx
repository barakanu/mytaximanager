import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { currentBusinessDay, fleetSettings } from "@mtm/services";
import { requireManagerPage } from "@/lib/session";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Notice, Page, PageHeader } from "@/components/ui/page";
import { EntityChangeHistory } from "@/features/audit/entity-change-history";
import {
  AlertWindowsForm,
  LanguageAndMailForm,
  ReminderTimesForm,
  ReportThresholdsForm,
} from "@/features/settings/fleet-settings-forms";
import { formatDay } from "@/lib/day";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("settings");
  return { title: t("alerts") };
}

/**
 * What a manager tunes about how the application reminds, warns and colours
 *: the reminder hours, the alert windows and the
 * papers every motorcycle carries, the report thresholds, the default language
 * and the mail sender's name. One card per subject, each saved with its own
 * reason; one history for the row they share, at the foot.
 */
export default async function AlertsSettingsPage() {
  const user = await requireManagerPage("/settings");
  const [t, format, settings, today] = await Promise.all([
    getTranslations(),
    getFormatter(),
    fleetSettings(),
    currentBusinessDay(),
  ]);
  // A change of the hours not yet in force: the page says from when.
  const pendingFrom =
    settings.remindersFrom !== null && settings.remindersFrom > today
      ? settings.remindersFrom
      : null;

  return (
    <Page width="narrow">
      <PageHeader
        back={{ href: "/settings", screen: t("settings.title") }}
        title={t("settings.alerts")}
      />

      <Card data-testid="reminders-card">
        <CardHeader title={t("settings.reminders")} help={t("settings.remindersHelp")} />
        <CardBody className="flex flex-col gap-4 pt-3">
          {pendingFrom ? (
            <Notice tone="info" testId="reminders-pending">
              {t("settings.remindersPending", {
                date: formatDay(format, pendingFrom, "dayLong"),
              })}
            </Notice>
          ) : null}
          <ReminderTimesForm settings={settings} />
        </CardBody>
      </Card>

      <Card data-testid="windows-card">
        <CardHeader title={t("settings.windows")} help={t("settings.windowsHelp")} />
        <CardBody className="pt-3">
          <AlertWindowsForm settings={settings} />
        </CardBody>
      </Card>

      <Card data-testid="thresholds-card">
        <CardHeader title={t("settings.thresholds")} help={t("settings.thresholdsHelp")} />
        <CardBody className="pt-3">
          <ReportThresholdsForm settings={settings} />
        </CardBody>
      </Card>

      <Card data-testid="language-and-mail-card">
        <CardHeader
          title={t("settings.languageAndMail")}
          help={t("settings.languageAndMailHelp")}
        />
        <CardBody className="flex flex-col gap-5 pt-3">
          <LanguageAndMailForm settings={settings} />
          <EntityChangeHistory entityType="FleetSettings" entityId={user.fleetId} canRevert />
        </CardBody>
      </Card>
    </Page>
  );
}
