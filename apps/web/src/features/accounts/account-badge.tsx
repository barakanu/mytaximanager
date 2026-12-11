import { getTranslations } from "next-intl/server";
import { type Role } from "@mtm/domain";
import { type ManagedAccount, temporaryPasswordExpired } from "@mtm/services";
import { Badge } from "@/components/ui/badge";

/**
 * The one state worth a badge on an account, in the order the states
 * exclude one another: erased, then withdrawn, then a temporary password
 * that ran out before it was used, then one still waiting to be replaced,
 * then an account that owes a second factor and has none, then the reader's
 * own row. Nothing for an ordinary active account: a row that says "active"
 * on every line says nothing.
 *
 * A missing second factor waits behind the temporary password. That password
 * is what the next sign-in has to replace; enrollment comes after it.
 */
export type AccountBadgeKind =
  | "erased"
  | "inactive"
  | "temporaryPasswordExpired"
  | "passwordChangePending"
  | "mfaMissing"
  | "you";

function hasMfa(account: Pick<ManagedAccount, "hasPasskey" | "hasTotp">): boolean {
  return account.hasPasskey || account.hasTotp;
}

/** Every account owes a second factor. Arguments stay for call-site clarity. */
export function accountOwesSecondFactor(_role?: Role, _platformRequiresMfa = true): boolean {
  return true;
}

export function accountBadgeKind(
  account: Pick<
    ManagedAccount,
    | "erasedAt"
    | "isActive"
    | "mustChangePassword"
    | "temporaryPasswordExpiresAt"
    | "hasPasskey"
    | "hasTotp"
  >,
  options: { isSelf?: boolean; renderedAt: number; secondFactorRequired?: boolean },
): AccountBadgeKind | null {
  if (account.erasedAt !== null) return "erased";
  if (!account.isActive) return "inactive";
  if (account.mustChangePassword) {
    return temporaryPasswordExpired(account, options.renderedAt)
      ? "temporaryPasswordExpired"
      : "passwordChangePending";
  }
  const owes = options.secondFactorRequired !== false;
  if (owes && !hasMfa(account)) return "mfaMissing";
  if (options.isSelf) return "you";
  return null;
}

/**
 * How many open accounts of this fleet hold no second factor.
 *
 * Withdrawn and erased accounts are already stopped; counting them would
 * warn about people who cannot sign in either way.
 */
export function mfaGap(
  accounts: readonly Pick<
    ManagedAccount,
    "isActive" | "erasedAt" | "hasPasskey" | "hasTotp" | "role"
  >[],
  _platformRequiresMfa = true,
): { without: number; accounts: number } {
  const open = accounts.filter((account) => account.isActive && account.erasedAt === null);
  return {
    accounts: open.length,
    without: open.filter((account) => !hasMfa(account)).length,
  };
}

export async function AccountBadge({
  account,
  isSelf = false,
  renderedAt,
  secondFactorRequired = true,
}: {
  account: ManagedAccount;
  isSelf?: boolean;
  renderedAt: number;
  secondFactorRequired?: boolean;
}) {
  const kind = accountBadgeKind(account, { isSelf, renderedAt, secondFactorRequired });
  if (!kind) return null;
  const t = await getTranslations("settings");
  if (kind === "erased") return <Badge tone="critical">{t("erased")}</Badge>;
  if (kind === "inactive") return <Badge tone="warning">{t("inactive")}</Badge>;
  if (kind === "temporaryPasswordExpired") {
    return <Badge tone="critical">{t("temporaryPasswordExpired")}</Badge>;
  }
  if (kind === "passwordChangePending") {
    return <Badge tone="warning">{t("passwordChangePending")}</Badge>;
  }
  if (kind === "mfaMissing") {
    return (
      <Badge tone="warning" testId="account-mfa" data-status="off">
        {t("mfaMissing")}
      </Badge>
    );
  }
  return <Badge tone="info">{t("you")}</Badge>;
}
