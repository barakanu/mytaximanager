import { useFormatter, useTranslations } from "next-intl";
import type { PlatformAccount } from "@mtm/services";
import { Badge } from "@/components/ui/badge";
import { RecordList, RecordRow } from "@/components/ui/record-row";
import { joinParts } from "@/components/domain/row-parts";
import { adminAccountHref } from "@/lib/routes";

/** What stands out about an account at a glance, the most pressing first. */
export function AccountStateBadge({ account }: { account: PlatformAccount }) {
  const t = useTranslations("admin");
  if (account.erasedAt) return <Badge tone="neutral">{t("accountErased")}</Badge>;
  if (!account.isActive) return <Badge tone="neutral">{t("accountInactive")}</Badge>;
  if (account.signIn.blockedUntil) {
    return (
      <Badge tone="critical" icon="alert" data-status="blocked">
        {t("accountBlocked")}
      </Badge>
    );
  }
  if (account.mustChangePassword) return <Badge tone="warning">{t("accountTemporary")}</Badge>;
  if (account.owesSecondFactor && account.passkeys === 0 && !account.hasTotp) {
    return (
      <Badge tone="warning" data-status="mfa-off" testId="account-mfa">
        {t("mfaMissing")}
      </Badge>
    );
  }
  if (account.isOperator) return <Badge tone="info">{t("accountOperator")}</Badge>;
  return null;
}

/** Accounts as the support desk lists them: who, how to reach them, where they sit. */
export function AccountRows({
  accounts,
  label,
  empty,
}: {
  accounts: readonly PlatformAccount[];
  label: string;
  empty: string;
}) {
  const t = useTranslations();
  const format = useFormatter();
  if (accounts.length === 0) return <p className="text-ink-muted text-sm">{empty}</p>;
  return (
    <RecordList label={label} testId="accounts">
      {accounts.map((account) => (
        <RecordRow
          key={account.id}
          href={adminAccountHref(account.id)}
          testId={`account-${account.username ?? account.email ?? account.id}`}
          title={joinParts(t("common.separator"), [
            account.name,
            account.email ?? account.username,
          ])}
          meta={joinParts(t("common.separator"), [
            account.memberships.map((seat) => seat.fleetName).join(", ") || t("admin.noFleet"),
            account.lastSignInAt
              ? t("admin.lastSignIn", {
                  date: format.dateTime(account.lastSignInAt, "instantShortWithTime"),
                })
              : t("admin.neverSignedIn"),
          ])}
          badge={<AccountStateBadge account={account} />}
          stackBadge
        />
      ))}
    </RecordList>
  );
}
