import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import {
  accountRequiresSecondFactor,
  isRecentlyReauthenticated,
  managedAccount,
} from "@mtm/services";
import { loadRecord } from "@/lib/load-record";
import { requireManagerPage } from "@/lib/session";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { Page, PageHeader } from "@/components/ui/page";
import { Fact, FactList } from "@/components/ui/stat";
import { PersonalDataExportLink } from "@/features/identity/personal-data-export-link";
import { EntityChangeHistory } from "@/features/audit/entity-change-history";
import { AccountBadge } from "@/features/accounts/account-badge";
import { EraseAccountForm, ReactivateAccountForm } from "@/features/accounts/account-forms";
import { EntityConnectionHistory } from "@/features/identity/connection-history";
import { DeactivateAccountForm } from "@/features/accounts/deactivate-form";
import { ManagedProfileForm } from "@/features/identity/profile-form";
import { ResetPasswordForm } from "@/features/accounts/reset-password-form";
import { enumLabel } from "@mtm/platform/i18n";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("settings");
  return { title: t("account") };
}

/**
 * One account, and everything a manager may do to it.
 *
 * What it is (the name, the identifier, the role, and the form that corrects
 * them), then what it may do (open the application or not, and the three
 * acts that change that: a deactivation, a temporary password, an erasure),
 * then what it did (its connections and its changes). The irreversible acts
 * stay folded and red, and ask for the manager's own password again.
 *
 * The manager's own account is the profile page: a page here that said so
 * would be a dead end.
 */
export default async function AccountPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireManagerPage("/settings");
  if (id === user.id) redirect("/settings/profile");
  const account = await loadRecord(id, (accountId) => managedAccount(user, accountId));
  const secondFactorRequired = await accountRequiresSecondFactor(account.id);

  const t = await getTranslations();
  const reauthConfirmed = isRecentlyReauthenticated(user.reauthenticatedAt);
  const renderedAt = Date.now();
  const erased = account.erasedAt !== null;
  const handle = account.username ?? account.id;
  const missingFactor =
    secondFactorRequired && account.isActive && !account.hasPasskey && !account.hasTotp;

  return (
    <Page width="narrow">
      <PageHeader
        back={{ href: "/settings/accounts", screen: t("settings.accounts") }}
        eyebrow={t("settings.account")}
        title={erased ? t("settings.erasedAccount") : account.name}
        description={enumLabel(t, "role", account.role)}
        actions={
          <AccountBadge
            account={account}
            renderedAt={renderedAt}
            secondFactorRequired={secondFactorRequired}
          />
        }
      />

      {erased ? null : (
        <Card>
          <CardHeader title={t("common.details")} />
          <CardBody className="flex flex-col gap-4 pt-3">
            {/* One of the two identifies the account; the address is a fact of
                its own only when it is not already the identifier. */}
            <FactList>
              <Fact
                label={t("settings.username")}
                value={account.username ?? account.email}
                tone="muted"
              />
              {account.username && account.email ? (
                <Fact label={t("auth.email")} value={account.email} tone="muted" />
              ) : null}
            </FactList>
            {/* Not rendered until opened: the account is read far more often
                than it is corrected, and the form asks for a password. */}
            {account.sharedWithAnotherFleet ? (
              <p className="text-ink-muted text-sm">{t("settings.identityShared")}</p>
            ) : null}
            <LazyDisclosure
              summary={t("settings.editProfile")}
              icon="edit"
              testId="edit-profile-disclosure"
            >
              <ManagedProfileForm
                accountId={account.id}
                name={account.name}
                username={account.username}
                email={account.email}
                role={account.role}
                reauthConfirmed={reauthConfirmed}
                lockIdentity={account.sharedWithAnotherFleet}
              />
            </LazyDisclosure>
          </CardBody>
        </Card>
      )}

      <Card>
        <CardHeader
          title={t("settings.access")}
          description={account.isActive ? t("settings.accessActive") : t("settings.accessInactive")}
        />
        <CardBody className="flex flex-col gap-3 pt-3">
          {erased ? null : (
            <FactList>
              <Fact
                label={t("settings.passkey")}
                tone="muted"
                value={
                  <span
                    data-testid="passkey-standing"
                    data-status={account.hasPasskey ? "on" : "off"}
                  >
                    {account.hasPasskey ? t("settings.passkeyOn") : t("settings.passkeyOff")}
                  </span>
                }
              />
              <Fact
                label={t("settings.totp")}
                tone="muted"
                value={
                  <span data-testid="totp-standing" data-status={account.hasTotp ? "on" : "off"}>
                    {account.hasTotp ? t("settings.totpOn") : t("settings.totpOff")}
                  </span>
                }
              />
            </FactList>
          )}
          {missingFactor ? (
            <p className="text-ink-muted text-sm">{t("settings.mfaStops")}</p>
          ) : null}
          {/* The one control that changes whether the account can sign in:
              nothing for an erased one, which nobody signs into again. */}
          {account.isActive ? (
            <DeactivateAccountForm accountId={account.id} reauthConfirmed={reauthConfirmed} />
          ) : erased ? null : (
            <ReactivateAccountForm accountId={account.id} />
          )}
          {erased || account.sharedWithAnotherFleet ? null : (
            <ResetPasswordForm
              accountId={account.id}
              testId={`reset-password-${handle}`}
              reauthConfirmed={reauthConfirmed}
            />
          )}
          {/* Folded away under the account, not a button beside "Reactivate":
              it cannot be undone, and only a withdrawn account may be erased.
              A person who also sits elsewhere is not erased from here. */}
          {account.isActive || erased || account.sharedWithAnotherFleet ? null : (
            <EraseAccountForm accountId={account.id} reauthConfirmed={reauthConfirmed} />
          )}
        </CardBody>
      </Card>

      <div className="flex flex-col gap-1">
        {erased ? null : <PersonalDataExportLink kind="user" id={account.id} />}
        <EntityConnectionHistory accountId={account.id} viewer={user} embedded />
        {erased ? null : (
          <EntityChangeHistory entityType="User" entityId={account.id} canRevert={false} />
        )}
      </div>
    </Page>
  );
}
