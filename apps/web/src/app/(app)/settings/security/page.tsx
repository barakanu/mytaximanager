import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import {
  accountRequiresSecondFactor,
  getTotpCredential,
  isRecentlyReauthenticated,
  listDeviceSessions,
  listTrustedDevices,
  listWebAuthnCredentials,
} from "@mtm/services";
import { requireUser } from "@/lib/session";
import { readDeviceToken } from "@/lib/device";
import {
  forgetListedTrustedDevice,
  revokeSession,
  signOutEverywhere,
} from "@/app/actions/security";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ActionForm, PendingSubmit } from "@/components/ui/action-form";
import { Disclosure } from "@/components/ui/disclosure";
import { Icon } from "@/components/ui/icon";
import { Page, PageHeader, SectionHeader } from "@/components/ui/page";
import { DangerZone } from "@/components/ui/danger-zone";
import { EntityChangeHistory } from "@/features/audit/entity-change-history";
import { Joined } from "@/components/domain/row-parts";
import { PasskeysPanel } from "@/features/settings/passkeys-panel";
import { TotpPanel } from "@/features/settings/totp-panel";
import { PasswordForm } from "@/features/settings/password-form";
import { UnlockCodeForm } from "@/features/settings/unlock-code-form";
import { deviceName } from "@/lib/device-name";
import { EntityConnectionHistory } from "@/features/identity/connection-history";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("settings");
  return { title: t("security") };
}

/**
 * Three cards, in the order a person worried about their account reads them:
 * what opens it (the password, the passkeys, the code), where it is open (the
 * devices, and the one control that closes them all), and who opened it (the
 * connection history). The explanations sit behind an "i" beside each heading.
 *
 * The one-tap forms — forget this device, revoke a session, sign out
 * everywhere — post to their actions before the bundle arrives, and once it
 * has, spin while the server answers and refuse a tap with no network in place
 * rather than through the error boundary.
 */
export default async function SecuritySettingsPage() {
  const user = await requireUser();
  const t = await getTranslations();
  const format = await getFormatter();
  const deviceToken = await readDeviceToken();
  const [sessions, trusted, passkeys, totp, secondFactorRequired] = await Promise.all([
    listDeviceSessions(user),
    user.hasPin ? listTrustedDevices(user, deviceToken) : Promise.resolve([]),
    listWebAuthnCredentials(user),
    getTotpCredential(user),
    accountRequiresSecondFactor(user.id),
  ]);
  const reauthConfirmed = isRecentlyReauthenticated(user.reauthenticatedAt);

  return (
    <Page width="narrow">
      <PageHeader
        back={{ href: "/settings", screen: t("settings.title") }}
        title={t("settings.security")}
      />

      <Card>
        <CardHeader title={t("settings.credentials")} />
        <CardBody className="flex flex-col gap-4 pt-3">
          <Disclosure summary={t("auth.changePassword")}>
            <PasswordForm />
          </Disclosure>

          <PasskeysPanel
            credentials={passkeys}
            required={secondFactorRequired}
            hasTotp={totp !== null}
            reauthConfirmed={reauthConfirmed}
          />
          <TotpPanel
            credential={totp}
            required={secondFactorRequired}
            hasPasskey={passkeys.length > 0}
            reauthConfirmed={reauthConfirmed}
          />

          <div className="flex flex-col gap-3 pt-4">
            <SectionHeader
              level={3}
              title={t("auth.pinTitle")}
              // Two sentences from two places, each on its own line rather
              // than joined by a space typed here.
              help={
                <>
                  <span className="block">{t("auth.pinExplain")}</span>
                  <span className="block">{t("settings.securityHelp")}</span>
                </>
              }
              action={
                user.hasPin ? (
                  <Badge tone="positive" icon="check">
                    {t("settings.active")}
                  </Badge>
                ) : null
              }
            />
            <UnlockCodeForm hasPin={user.hasPin} reauthConfirmed={reauthConfirmed} />

            {trusted.length > 0 ? (
              <div className="flex flex-col gap-1 text-sm">
                <p className="text-ink-faint text-xs">{t("auth.pinDevices")}</p>
                <ul className="divide-line/60 flex flex-col divide-y">
                  {trusted.map((device) => (
                    <li
                      key={device.id}
                      className="flex min-h-11 items-center justify-between gap-4 py-2"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <Icon name="device" size="1.05em" className="text-ink-faint shrink-0" />
                        <span className="min-w-0">
                          <span
                            className="text-ink-muted block truncate"
                            title={device.label ?? undefined}
                            data-testid="trusted-device"
                          >
                            {deviceName(t, device.label)}
                            {device.isThisDevice ? (
                              <span className="text-ink-faint ml-2 text-xs">
                                {t("settings.thisDevice")}
                              </span>
                            ) : null}
                          </span>
                          <span className="text-ink-faint block text-xs">
                            {t("settings.lastSeen", {
                              date: format.dateTime(device.lastUsedAt, "instantNumeric"),
                            })}
                          </span>
                        </span>
                      </span>
                      <ActionForm action={forgetListedTrustedDevice}>
                        <input type="hidden" name="id" value={device.id} />
                        <PendingSubmit
                          variant="ghost"
                          size="sm"
                          data-testid={
                            device.isThisDevice ? "forget-this-device" : "forget-trusted-device"
                          }
                        >
                          {t("auth.forgetDevice")}
                        </PendingSubmit>
                      </ActionForm>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t("settings.devices")} description={t("settings.devicesHelp")} />
        <CardBody className="flex flex-col gap-3 pt-3 text-sm">
          <ul className="divide-line/60 flex flex-col divide-y">
            {sessions.map((session) => (
              <li
                key={session.id}
                className="flex min-h-14 items-center justify-between gap-4 py-2"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Icon name="device" size="1.05em" className="text-ink-faint shrink-0" />
                  <span className="min-w-0">
                    <span
                      className="text-ink block truncate font-medium"
                      title={session.userAgent ?? undefined}
                      data-testid="session-device"
                    >
                      {deviceName(t, session.userAgent)}
                    </span>
                    <span className="text-ink-faint block text-xs">
                      <Joined
                        parts={[
                          t("settings.lastSeen", {
                            date: format.dateTime(session.lastSeenAt, "instantNumeric"),
                          }),
                          session.id === user.sessionId && t("settings.thisDevice"),
                        ]}
                      />
                    </span>
                  </span>
                </span>
                {session.id !== user.sessionId ? (
                  <ActionForm action={revokeSession}>
                    <input type="hidden" name="id" value={session.id} />
                    <PendingSubmit variant="ghost" size="sm" data-testid="revoke-session">
                      {t("settings.revokeDevice")}
                    </PendingSubmit>
                  </ActionForm>
                ) : null}
              </li>
            ))}
          </ul>
          <DangerZone
            summary={t("settings.signOutEverywhere")}
            help={t("settings.signOutEverywhereHelp")}
            icon="signOut"
            testId="sign-out-everywhere-zone"
          >
            <ActionForm action={signOutEverywhere}>
              <PendingSubmit variant="danger" icon="signOut" data-testid="sign-out-everywhere">
                {t("settings.signOutEverywhere")}
              </PendingSubmit>
            </ActionForm>
          </DangerZone>
        </CardBody>
      </Card>

      <Card data-testid="connection-history">
        <CardHeader
          title={t("settings.connectionHistory")}
          help={t("settings.connectionHistoryHelp")}
        />
        <CardBody className="pt-3">
          <EntityConnectionHistory accountId={user.id} viewer={user} />
        </CardBody>
      </Card>

      {/* Credentials and sessions are historised; they cannot be restored. */}
      <EntityChangeHistory entityType="User" entityId={user.id} canRevert={false} />
    </Page>
  );
}
