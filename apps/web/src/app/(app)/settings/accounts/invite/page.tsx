import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { enumLabel } from "@mtm/platform/i18n";
import { fleetProfile, listPendingInvitations } from "@mtm/services";
import { requireManagerPage } from "@/lib/session";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { RecordList } from "@/components/ui/record-row";
import { joinParts } from "@/components/domain/row-parts";
import { InviteForm, RevokeInvitationForm } from "@/features/accounts/invitation-forms";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("invitations");
  return { title: t("title") };
}

/**
 * Inviting someone into the fleet: a link that seats them with a role, and
 * the links still open, each revocable until it is used.
 */
export default async function InvitePage() {
  const user = await requireManagerPage("/settings/accounts");
  const t = await getTranslations();
  const format = await getFormatter();
  const [profile, pending] = await Promise.all([fleetProfile(user), listPendingInvitations(user)]);
  return (
    <Page width="narrow">
      <PageHeader
        back={{ href: "/settings/accounts", screen: t("settings.accounts") }}
        title={t("invitations.title")}
        description={t("invitations.lead")}
      />
      <Card>
        <CardBody>
          <InviteForm fleetName={profile.name} />
        </CardBody>
      </Card>
      <Card>
        <CardHeader title={t("invitations.pendingTitle")} />
        <CardBody>
          {pending.length === 0 ? (
            <EmptyState compact title={t("invitations.pendingEmpty")} />
          ) : (
            <RecordList label={t("invitations.pendingTitle")} testId="pending-invitations">
              {pending.map((invitation) => (
                <li
                  key={invitation.id}
                  className="flex items-center justify-between gap-3 px-4 py-3"
                >
                  <span className="min-w-0">
                    <span className="text-ink block">{enumLabel(t, "role", invitation.role)}</span>
                    <span className="text-ink-muted block text-sm">
                      {joinParts(t("common.separator"), [
                        invitation.createdBy,
                        t("invitations.until", {
                          date: format.dateTime(invitation.expiresAt, "instantLong"),
                        }),
                      ])}
                    </span>
                  </span>
                  <RevokeInvitationForm id={invitation.id} />
                </li>
              ))}
            </RecordList>
          )}
        </CardBody>
      </Card>
    </Page>
  );
}
