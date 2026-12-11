import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { listManagedAccounts } from "@mtm/services";
import { requireManagerPage } from "@/lib/session";
import { ButtonLink } from "@/components/ui/button";
import { Notice, Page, PageHeader } from "@/components/ui/page";
import { RecordList, RecordRow } from "@/components/ui/record-row";
import { joinParts } from "@/components/domain/row-parts";
import { AccountBadge, mfaGap } from "@/features/accounts/account-badge";
import { accountHref } from "@/lib/routes";
import { enumLabel } from "@mtm/platform/i18n";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("settings");
  return { title: t("accounts") };
}

/**
 * Who can open the application: one row per account, each a way into the
 * account's own page, where everything that can be done to it lives.
 *
 * The list used to carry every control on every row — a profile form, a
 * password reset, a deactivation, two histories — and four accounts ran to
 * three screens on a phone. The reader's own account leads to their profile:
 * that is where it is changed, and a page saying so would be a dead end.
 */
export default async function AccountsSettingsPage() {
  const user = await requireManagerPage("/settings");

  const t = await getTranslations();
  const accounts = await listManagedAccounts(user);
  const renderedAt = Date.now();
  const gap = mfaGap(accounts);

  return (
    <Page width="narrow">
      <PageHeader
        back={{ href: "/settings", screen: t("settings.title") }}
        title={t("settings.accounts")}
        description={t("invitations.accountsLead")}
        actions={
          <>
            <ButtonLink
              href="/settings/accounts/invite"
              variant="primary"
              icon="plus"
              data-testid="invite-someone"
            >
              {t("invitations.title")}
            </ButtonLink>
            <ButtonLink href="/settings/accounts/new" variant="secondary">
              {t("settings.addAccount")}
            </ButtonLink>
          </>
        }
      />

      {gap.without > 0 ? (
        <Notice tone="warning" testId="mfa-gap">
          {t("settings.mfaStopped", gap)}
        </Notice>
      ) : null}

      <RecordList label={t("settings.accounts")} testId="accounts">
        {accounts.map((account) => {
          const isSelf = account.id === user.id;
          const erased = account.erasedAt !== null;
          return (
            <RecordRow
              key={account.id}
              href={isSelf ? "/settings/profile" : accountHref(account.id)}
              testId={`account-${account.username ?? account.id}`}
              title={erased ? t("settings.erasedAccount") : account.name}
              meta={
                erased
                  ? enumLabel(t, "role", account.role)
                  : joinParts(t("common.separator"), [
                      account.username ?? account.email,
                      enumLabel(t, "role", account.role),
                    ])
              }
              badge={<AccountBadge account={account} isSelf={isSelf} renderedAt={renderedAt} />}
              muted={erased}
            />
          );
        })}
      </RecordList>
    </Page>
  );
}
