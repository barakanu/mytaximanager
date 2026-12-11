import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { isFleetManager } from "@mtm/domain";
import { listAccountFleets } from "@mtm/services";
import { requireUser } from "@/lib/session";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { OpenFleetForm } from "@/features/settings/fleet-profile-forms";
import { switchFleet } from "@/app/actions/account";
import { Notice, Page, PageHeader } from "@/components/ui/page";
import { ActionForm, PendingSubmit } from "@/components/ui/action-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("settings");
  return { title: t("fleets") };
}

/**
 * Which fleet this session is working in, and a way to open another membership.
 */
export default async function FleetsSettingsPage() {
  const user = await requireUser();
  const t = await getTranslations("settings");
  const fleets = await listAccountFleets(user.id);

  return (
    <Page width="narrow">
      <PageHeader
        back={{ href: "/settings", screen: t("title") }}
        title={t("fleets")}
        description={t("fleetsPageHelp")}
      />

      {fleets.length <= 1 ? <Notice tone="info">{t("fleetsOnlyOne")}</Notice> : null}

      <ul className="flex flex-col gap-3">
        {fleets.map((fleet) => {
          const active = fleet.fleetId === user.fleetId;
          return (
            <li
              key={fleet.fleetId}
              className="border-hairline rounded-control flex flex-col gap-2 border px-4 py-3"
              data-testid={active ? "active-fleet" : "other-fleet"}
            >
              <div className="flex flex-col gap-0.5">
                <p className="text-ink text-base font-medium">{fleet.name}</p>
                {active ? <p className="text-ink-muted text-sm">{t("fleetsCurrent")}</p> : null}
              </div>
              {active ? null : (
                <ActionForm action={switchFleet}>
                  <input type="hidden" name="fleetId" value={fleet.fleetId} />
                  <PendingSubmit size="sm">{t("fleetsSwitch")}</PendingSubmit>
                </ActionForm>
              )}
            </li>
          );
        })}
      </ul>

      {isFleetManager(user.role) ? (
        <Card>
          <CardHeader title={t("fleetsOpenTitle")} description={t("fleetsOpenHelp")} />
          <CardBody>
            <OpenFleetForm />
          </CardBody>
        </Card>
      ) : null}
    </Page>
  );
}
