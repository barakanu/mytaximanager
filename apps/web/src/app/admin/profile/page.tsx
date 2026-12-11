import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { isRecentlyReauthenticated, platformProfile } from "@mtm/services";
import { requirePlatformOperator } from "@/lib/session";
import { Card, CardBody } from "@/components/ui/card";
import { Page, PageHeader } from "@/components/ui/page";
import { PlatformProfileForm } from "@/features/platform/platform-profile-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin");
  return { title: t("profileTitle") };
}

/**
 * The platform's own coordinates — how fleets pay it, how they reach it, who
 * sells — written here and read by every fleet's billing page, the help, the
 * terms and the invoices.
 */
export default async function AdminProfilePage() {
  const operator = await requirePlatformOperator();
  const t = await getTranslations("admin");
  const profile = await platformProfile();
  return (
    <Page width="medium">
      <PageHeader title={t("profileTitle")} description={t("profileLead")} />
      <Card>
        <CardBody>
          <PlatformProfileForm
            profile={profile}
            reauthConfirmed={isRecentlyReauthenticated(operator.reauthenticatedAt)}
          />
        </CardBody>
      </Card>
    </Page>
  );
}
