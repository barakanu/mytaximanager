import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { foreignCurrencyOf } from "@mtm/domain";
import {
  currentBusinessDay,
  isRecentlyReauthenticated,
  operatingTerms,
  structureIsFixed,
} from "@mtm/services";
import { requireManagerPage } from "@/lib/session";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EntityChangeHistory } from "@/features/audit/entity-change-history";
import { Page, PageHeader } from "@/components/ui/page";
import { OperatingDefaultsForm } from "@/features/settings/operating-defaults-form";
import { OperatingStructureForm } from "@/features/settings/operating-structure-form";
import { PegCheck } from "@/features/settings/peg-check";
import { WorkingWeekSection } from "@/features/settings/working-week-section";
import { ActivityStartCard } from "@/features/settings/activity-start-card";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("settings");
  return { title: t("operation") };
}

export default async function OperationSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const user = await requireManagerPage("/settings");
  // Opened from getting started: the reason for the first change is known.
  const fromSetup = (await searchParams).from === "setup";

  const t = await getTranslations();
  const [terms, structureFixed, today] = await Promise.all([
    operatingTerms(),
    structureIsFixed(),
    currentBusinessDay(),
  ]);
  const reauthConfirmed = isRecentlyReauthenticated(user.reauthenticatedAt);
  const foreignCurrency = foreignCurrencyOf(terms);

  return (
    <Page width="narrow">
      <PageHeader
        back={{
          href: fromSetup ? "/settings/setup" : "/settings",
          screen: fromSetup ? t("settings.setupTitle") : t("settings.title"),
        }}
        title={t("settings.operation")}
      />

      <Card>
        <CardHeader title={t("settings.defaults")} help={t("settings.defaultsHelp")} />
        <CardBody className="flex flex-col gap-5 pt-3">
          <OperatingDefaultsForm
            dailyTarget={terms.defaultDailyTarget}
            maintenanceShare={terms.defaultMaintenanceShare}
            suggestedReason={fromSetup ? t("settings.setupReason") : undefined}
            fromSetup={fromSetup}
          />

          <EntityChangeHistory entityType="Operation" entityId={user.fleetId} canRevert />
        </CardBody>
      </Card>

      <ActivityStartCard />

      <WorkingWeekSection
        today={today}
        suggestedReason={fromSetup ? t("settings.setupReason") : undefined}
        fromSetup={fromSetup}
      />

      <Card data-testid="structure-card">
        <CardHeader title={t("settings.structure")} help={t("settings.structureHelp")} />
        <CardBody className="pt-3">
          {/* The row's history is the defaults' above: one row, one trail. */}
          <OperatingStructureForm
            timeZone={terms.timeZone}
            currency={terms.currency}
            peg={
              terms.fixedRate
                ? {
                    foreignCode: terms.fixedRate.foreignCode,
                    foreignExponent: terms.fixedRate.foreignMinorUnitExponent,
                    scaledRate: terms.fixedRate.scaledRate,
                  }
                : null
            }
            structureFixed={structureFixed}
            reauthConfirmed={reauthConfirmed}
            fromSetup={fromSetup}
          />
        </CardBody>
      </Card>

      {terms.fixedRate && foreignCurrency ? (
        <Card data-testid="peg-check-card">
          <CardHeader title={t("settings.pegCheck")} help={t("settings.pegCheckHelp")} />
          <CardBody className="pt-3">
            <PegCheck
              peg={terms.fixedRate}
              operatingCurrency={terms.currency}
              foreignCurrency={foreignCurrency}
            />
          </CardBody>
        </Card>
      ) : null}
    </Page>
  );
}
