import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { isFleetManager } from "@mtm/domain";
import { digestPreference } from "@mtm/services";
import { requireUser } from "@/lib/session";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Page, PageHeader } from "@/components/ui/page";
import { PushToggle } from "@/features/identity/push-toggle";
import { DigestForm } from "@/features/settings/digest-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("settings");
  return { title: t("notificationsPage") };
}

/**
 * What reaches the reader without them opening the application: the evening
 * reminder on this device, and the weekly summary by mail. The digest lived on
 * the profile page and was looked for here, where the hub's line promised it.
 */
export default async function NotificationsSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string }>;
}) {
  const user = await requireUser();
  const t = await getTranslations();
  const manages = isFleetManager(user.role);
  const digest = await digestPreference(user);
  const { from } = await searchParams;
  const fromSetup = from === "setup";

  return (
    <Page width="narrow">
      <PageHeader
        back={
          fromSetup
            ? { href: "/settings/setup", screen: t("settings.setupTitle") }
            : { href: "/settings", screen: t("settings.title") }
        }
        title={t("settings.notificationsPage")}
      />

      <Card id="reminders">
        <CardHeader title={t("notifications.title")} description={t("notifications.enableHelp")} />
        <CardBody className="pt-3">
          <PushToggle receivesReminders={manages} />
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t("field.weeklyDigest")} description={t("settings.weeklyDigestHelp")} />
        <CardBody className="pt-3">
          <DigestForm optedOut={!digest.weeklyDigest} hasEmail={digest.hasEmail} />
        </CardBody>
      </Card>
    </Page>
  );
}
