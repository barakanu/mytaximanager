import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { toSupportedLocale, enumLabel } from "@mtm/platform/i18n";
import { isFleetManager } from "@mtm/domain";
import { isRecentlyReauthenticated } from "@mtm/services";
import { requireUser } from "@/lib/session";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { Figure } from "@/components/ui/stat";
import { Page, PageHeader } from "@/components/ui/page";
import { ThemeSettings } from "@/features/identity/theme-settings";
import { PersonalDataExportLink } from "@/features/identity/personal-data-export-link";
import { EntityChangeHistory } from "@/features/audit/entity-change-history";
import { LocaleForm } from "@/features/settings/locale-form";
import { OwnProfileForm, OwnRoleForm } from "@/features/identity/profile-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("settings");
  return { title: t("profile") };
}

/**
 * Who the reader is, and how the application reads to them: the name and
 * identifier, the role, the language, the theme. What reaches them — the
 * weekly summary, the evening reminders — is the notifications page's; the
 * digest sat here beside the theme and was looked for under notifications.
 */
export default async function ProfileSettingsPage() {
  const user = await requireUser();
  const t = await getTranslations();
  const manages = isFleetManager(user.role);
  const reauthConfirmed = isRecentlyReauthenticated(user.reauthenticatedAt);

  return (
    <Page width="narrow">
      <PageHeader
        back={{ href: "/settings", screen: t("settings.title") }}
        title={t("settings.profile")}
      />

      {/* No heading of its own: the page's title is this card's name, and the
          form is open because a name and an identifier are what the page is. */}
      <Card>
        <CardBody className="flex flex-col gap-4">
          <OwnProfileForm name={user.name} username={user.username} email={user.email} />
          <div className="flex flex-col gap-3 pt-4">
            <Figure label={t("field.role")} value={enumLabel(t, "role", user.role)} />
            {/* Folded away, and not rendered until opened: the form asks for
                the password again, and a password field standing open at rest
                under "Role" read as a second sign-in on every visit. */}
            {manages ? (
              <LazyDisclosure summary={t("settings.changeRole")} testId="change-role-disclosure">
                <OwnRoleForm role={user.role} reauthConfirmed={reauthConfirmed} />
              </LazyDisclosure>
            ) : null}
          </div>
          <div className="flex flex-col gap-1 pt-4">
            <PersonalDataExportLink kind="user" id="self" />
            {/* Profile audits carry derived flags only — history is readable,
                restore is refused by the service and hidden here. */}
            <EntityChangeHistory entityType="User" entityId={user.id} canRevert={false} />
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t("field.locale")} description={t("settings.languageHelp")} />
        <CardBody className="pt-3">
          <LocaleForm current={toSupportedLocale(user.locale)} />
        </CardBody>
      </Card>

      <ThemeSettings />
    </Page>
  );
}
