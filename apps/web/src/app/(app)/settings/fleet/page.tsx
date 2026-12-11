import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { fleetProfile } from "@mtm/services";
import { requireManagerPage } from "@/lib/session";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Page, PageHeader } from "@/components/ui/page";
import { Fact, FactList } from "@/components/ui/stat";
import { TextLink } from "@/components/ui/text-link";
import { FleetProfileForm } from "@/features/settings/fleet-profile-forms";
import { firstParam } from "@/lib/search-params";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("settings");
  return { title: t("fleetProfile") };
}

/**
 * The fleet as the platform knows it: the name everyone reads at the top of
 * the screen, the telephone the platform reaches it on, the address invoices
 * print, and the reference a payment quotes.
 */
export default async function FleetProfilePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireManagerPage("/settings");
  const t = await getTranslations();
  const profile = await fleetProfile(user);
  const fromParam = firstParam((await searchParams).from);
  const from = fromParam === "setup" || fromParam === "billing" ? fromParam : undefined;
  const back =
    from === "setup"
      ? { href: "/settings/setup" as const, screen: t("settings.setupTitle") }
      : from === "billing"
        ? { href: "/billing" as const, screen: t("billing.title") }
        : { href: "/settings" as const, screen: t("settings.title") };
  return (
    <Page width="narrow">
      <PageHeader
        back={back}
        title={t("settings.fleetProfile")}
        description={t("settings.fleetProfilePageHelp")}
      />
      <Card>
        <CardBody>
          <FleetProfileForm
            name={profile.name}
            contactPhone={profile.contactPhone}
            billingAddress={profile.billingAddress}
            {...(from ? { from } : {})}
          />
        </CardBody>
      </Card>
      <Card>
        <CardHeader title={t("billing.referenceLabel")} />
        <CardBody className="flex flex-col gap-3">
          <FactList>
            <Fact label={t("billing.referenceLabel")} value={profile.reference} />
          </FactList>
          <TextLink href="/billing" standalone className="text-sm">
            {t("billing.open")}
          </TextLink>
        </CardBody>
      </Card>
    </Page>
  );
}
