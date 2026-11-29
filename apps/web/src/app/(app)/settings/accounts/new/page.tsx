import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { isRecentlyReauthenticated } from "@mtm/services";
import { requireManagerPage } from "@/lib/session";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Page, PageHeader } from "@/components/ui/page";
import { GrantMembershipForm, NewAccountForm } from "@/features/accounts/account-forms";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("settings");
  return { title: t("addAccount") };
}

/**
 * Seating someone on this fleet without an invitation link: either an
 * account that already signs in elsewhere, or a brand-new one with a
 * temporary password handed over in person.
 *
 * Two jobs, two cards — FormPage is built for one sticky submit, and stacking
 * both forms under it pinned only the second. Invitation by link stays on
 * its own page: that is the way that never needs a password handed over.
 */
export default async function NewAccountPage() {
  const user = await requireManagerPage("/settings");
  const t = await getTranslations();
  const reauthConfirmed = isRecentlyReauthenticated(user.reauthenticatedAt);

  return (
    <Page width="narrow">
      <PageHeader
        title={t("settings.addAccount")}
        description={t("settings.addAccountWays")}
        back={{
          href: "/settings/accounts",
          screen: t("settings.accounts"),
        }}
      />
      <Card>
        <CardHeader title={t("settings.grantMembership")} />
        <CardBody>
          <GrantMembershipForm reauthConfirmed={reauthConfirmed} />
        </CardBody>
      </Card>
      <Card>
        <CardHeader title={t("settings.newAccount")} />
        <CardBody>
          <NewAccountForm reauthConfirmed={reauthConfirmed} />
        </CardBody>
      </Card>
    </Page>
  );
}
