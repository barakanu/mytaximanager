import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import type { Role } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { type PlatformAccount, isRecentlyReauthenticated, platformAccount } from "@mtm/services";
import { requirePlatformOperator } from "@/lib/session";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Notice, Page, PageHeader } from "@/components/ui/page";
import { Fact, FactList } from "@/components/ui/stat";
import { TextLink } from "@/components/ui/text-link";
import { joinParts } from "@/components/domain/row-parts";
import { adminFleetHref } from "@/lib/routes";
import {
  closeAccessAsOperator,
  issueTemporaryPasswordAsOperator,
  sendResetLinkAsOperator,
  unblockSignInAsOperator,
} from "@/app/actions/support";
import { AccountStateBadge } from "@/features/platform/account-rows";
import { OperatorActForm } from "@/features/platform/operator-act-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin");
  return { title: t("accountTitle") };
}

async function load(operatorId: string, id: string): Promise<PlatformAccount> {
  try {
    return await platformAccount(operatorId, id);
  } catch {
    notFound();
  }
}

/**
 * One account as the support desk sees it — who it is, where it sits, how it
 * signs in and whether anything stops it — and the acts that bring its holder
 * back: a link by mail, a temporary password, the sign-in block lifted, every
 * session closed.
 */
export default async function AdminAccountPage({ params }: { params: Promise<{ id: string }> }) {
  const operator = await requirePlatformOperator();
  const { id } = await params;
  const account = await load(operator.id, id);
  const t = await getTranslations();
  const format = await getFormatter();
  const reauth = isRecentlyReauthenticated(operator.reauthenticatedAt);
  const own = account.id === operator.id;
  const actsOpen = !own && !account.erasedAt;
  const when = (date: Date | null, none: string) =>
    date ? format.dateTime(date, "instantShortWithTime") : none;

  return (
    <Page width="medium">
      <PageHeader
        back={{ href: "/admin/accounts", screen: t("admin.accountsTitle") }}
        eyebrow={account.username ?? account.email ?? undefined}
        title={account.name}
        actions={<AccountStateBadge account={account} />}
      />

      <Card>
        <CardHeader title={t("admin.accountFacts")} />
        <CardBody>
          <FactList>
            <Fact label={t("admin.accountHandle")} value={account.username ?? t("admin.none")} />
            <Fact
              label={t("admin.accountEmail")}
              value={
                account.email ? (
                  <a className="underline" href={`mailto:${account.email}`}>
                    {account.email}
                  </a>
                ) : (
                  t("admin.none")
                )
              }
            />
            <Fact
              label={t("admin.accountOpenedOn")}
              value={format.dateTime(account.createdAt, "instantLong")}
            />
            <Fact
              label={t("admin.lastSignInLabel")}
              value={when(account.lastSignInAt, t("admin.neverSignedIn"))}
            />
            <Fact
              label={t("admin.lastSeen")}
              value={when(account.lastSeenAt, t("admin.noActivity"))}
            />
            <Fact
              label={t("admin.openSessions")}
              value={t("admin.sessionsCount", { count: account.openSessions })}
            />
            <Fact
              label={t("admin.passkeyHeld")}
              value={t("admin.passkeysCount", { count: account.passkeys })}
            />
            <Fact
              label={t("admin.totpHeld")}
              value={account.hasTotp ? t("admin.totpOn") : t("admin.totpOff")}
            />
            <Fact
              label={t("admin.signInState")}
              value={
                account.signIn.blockedUntil
                  ? t("admin.signInBlocked", {
                      time: format.dateTime(account.signIn.blockedUntil, "instantTime"),
                      count: account.signIn.attempts,
                    })
                  : account.signIn.attempts > 0
                    ? t("admin.signInAttempts", { count: account.signIn.attempts })
                    : t("admin.signInClear")
              }
            />
            {account.mustChangePassword ? (
              <Fact
                label={t("admin.temporaryPassword")}
                value={
                  account.temporaryPasswordExpiresAt
                    ? t("admin.temporaryUntil", {
                        time: format.dateTime(
                          account.temporaryPasswordExpiresAt,
                          "instantShortWithTime",
                        ),
                      })
                    : t("admin.temporaryPending")
                }
              />
            ) : null}
          </FactList>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t("admin.accountFleets")} />
        <CardBody>
          {account.memberships.length === 0 ? (
            <p className="text-ink-muted text-sm">{t("admin.noFleet")}</p>
          ) : (
            <ul className="flex flex-col gap-2" data-testid="account-fleets">
              {account.memberships.map((seat) => (
                <li key={seat.fleetId} className="flex flex-wrap items-baseline gap-x-3">
                  <TextLink href={adminFleetHref(seat.fleetId)}>
                    {joinParts(t("common.separator"), [seat.fleetName, seat.fleetReference])}
                  </TextLink>
                  <span
                    className={
                      seat.isActive
                        ? "text-ink-muted text-sm"
                        : "text-ink-faint text-sm line-through"
                    }
                  >
                    {enumLabel(t, "role", seat.role as Role)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      <section className="flex flex-col gap-3" data-testid="support-acts">
        <h2 className="text-lg font-semibold">{t("admin.supportTitle")}</h2>
        {own ? <Notice tone="info">{t("admin.supportOwnAccount")}</Notice> : null}
        {account.erasedAt ? <Notice tone="info">{t("admin.supportErased")}</Notice> : null}
        {actsOpen ? (
          <div className="flex flex-col gap-2">
            {account.email && account.isActive ? (
              <OperatorActForm
                action={sendResetLinkAsOperator}
                accountId={account.id}
                summary={t("admin.actLink")}
                help={t("admin.actLinkHelp", { email: account.email })}
                submit={t("admin.actLinkSubmit")}
                testId="act-link"
              />
            ) : null}
            <OperatorActForm
              action={issueTemporaryPasswordAsOperator}
              accountId={account.id}
              summary={t("admin.actPassword")}
              help={t("admin.actPasswordHelp")}
              submit={t("admin.actPasswordSubmit")}
              tone="danger"
              reauth={reauth}
              testId="act-password"
            />
            {account.signIn.attempts > 0 ? (
              <OperatorActForm
                action={unblockSignInAsOperator}
                accountId={account.id}
                summary={t("admin.actUnblock")}
                help={t("admin.actUnblockHelp")}
                submit={t("admin.actUnblockSubmit")}
                testId="act-unblock"
              />
            ) : null}
            <OperatorActForm
              action={closeAccessAsOperator}
              accountId={account.id}
              summary={t("admin.actClose")}
              help={t("admin.actCloseHelp")}
              submit={t("admin.actCloseSubmit")}
              tone="danger"
              reauth={reauth}
              option={{ name: "factors", label: t("admin.actClosePasskeys") }}
              testId="act-close"
            />
          </div>
        ) : null}
      </section>
    </Page>
  );
}
