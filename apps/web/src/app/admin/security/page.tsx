import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import type { AuditAction } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import {
  mfaCoverage,
  platformAccountsWithoutMfa,
  platformBlockedAccounts,
  platformSecurityEvents,
  platformSecurityPressure,
} from "@mtm/services";
import { requirePlatformOperator } from "@/lib/session";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Page, PageHeader } from "@/components/ui/page";
import { RecordList, RecordRow } from "@/components/ui/record-row";
import { TextLink } from "@/components/ui/text-link";
import { joinParts } from "@/components/domain/row-parts";
import { adminAccountHref, hrefWith } from "@/lib/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin");
  return { title: t("securityTitle") };
}

function instantParam(value: string | string[] | undefined): Date | null {
  if (typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * The platform's security in one place: who still owes a second factor, the
 * accounts a sign-in block holds right now, and the trail of acts on access
 * across every fleet — with everything an operator did — a page at a time.
 */
export default async function AdminSecurityPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const operator = await requirePlatformOperator();
  const t = await getTranslations();
  const format = await getFormatter();
  const before = instantParam((await searchParams).before);
  const [coverage, withoutMfa, pressure, blocked, { events, older }] = await Promise.all([
    mfaCoverage(operator.id),
    platformAccountsWithoutMfa(operator.id),
    platformSecurityPressure(operator.id),
    platformBlockedAccounts(operator.id),
    platformSecurityEvents(operator.id, before),
  ]);

  return (
    <Page>
      <PageHeader title={t("admin.securityTitle")} description={t("admin.securityLead")} />

      <section className="flex flex-col gap-3" data-testid="mfa-policy">
        <h2 className="text-lg font-semibold">{t("admin.mfaTitle")}</h2>
        <p className="text-ink-faint text-sm">{t("admin.mfaLead")}</p>
        <p className="text-ink-muted text-sm" data-testid="mfa-coverage">
          {t("admin.mfaCoverage", { without: coverage.without, accounts: coverage.accounts })}
        </p>
        {withoutMfa.length === 0 ? (
          <p className="text-ink-muted text-sm">{t("admin.mfaWithoutEmpty")}</p>
        ) : (
          <RecordList label={t("admin.mfaWithoutTitle")} testId="mfa-without-accounts">
            {withoutMfa.map((account) => (
              <RecordRow
                key={account.id}
                href={adminAccountHref(account.id)}
                title={joinParts(t("common.separator"), [
                  account.name,
                  account.email ?? account.username,
                ])}
                meta={
                  account.fleets.length > 0
                    ? account.fleets.join(t("common.separator"))
                    : t("admin.noFleet")
                }
              />
            ))}
          </RecordList>
        )}
      </section>

      <section className="flex flex-col gap-3" data-testid="security-pressure">
        <h2 className="text-lg font-semibold">{t("admin.pressureTitle")}</h2>
        <p className="text-ink-faint text-sm">
          {t("admin.pressureLead", { hours: pressure.windowHours })}
        </p>
        <ul className="text-ink-muted flex flex-col gap-1 text-sm">
          <li data-testid="pressure-sign-in-failed">
            {t("admin.pressureSignInFailed", { count: pressure.signInFailed })}
          </li>
          <li data-testid="pressure-mfa-failed">
            {t("admin.pressureMfaFailed", { count: pressure.mfaFailed })}
          </li>
          <li data-testid="pressure-authz-denied">
            {t("admin.pressureAuthzDenied", { count: pressure.authorizationDenied })}
          </li>
          <li data-testid="pressure-exports">
            {t("admin.pressureExports", { count: pressure.exports })}
          </li>
        </ul>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t("admin.blockedTitle")}</h2>
        {blocked.length === 0 ? (
          <p className="text-ink-muted text-sm">{t("admin.blockedEmpty")}</p>
        ) : (
          <RecordList label={t("admin.blockedTitle")} testId="blocked-accounts">
            {blocked.map((account) => (
              <RecordRow
                key={account.id}
                href={adminAccountHref(account.id)}
                title={joinParts(t("common.separator"), [
                  account.name,
                  account.email ?? account.username,
                ])}
                meta={t("admin.signInBlocked", {
                  time: format.dateTime(account.blockedUntil, "instantTime"),
                  count: account.attempts,
                })}
              />
            ))}
          </RecordList>
        )}
      </section>

      <Card>
        <CardHeader title={t("admin.trailTitle")} description={t("admin.trailLead")} />
        <CardBody>
          {events.length === 0 ? (
            <p className="text-ink-muted text-sm">{t("admin.trailEmpty")}</p>
          ) : (
            <ol className="divide-line flex flex-col divide-y" data-testid="security-trail">
              {events.map((event) => (
                <li key={event.id} className="flex flex-col gap-1 py-3">
                  <span className="flex flex-wrap items-baseline gap-x-3">
                    <span className="font-medium">
                      {enumLabel(t, "auditAction", event.action as AuditAction)}
                    </span>
                    <span className="text-ink-muted text-sm">
                      {format.dateTime(event.occurredAt, "instantShortWithTime")}
                    </span>
                  </span>
                  <span className="text-ink-muted text-sm">
                    {joinParts(t("common.separator"), [
                      event.subjectName ? t("admin.trailOn", { name: event.subjectName }) : null,
                      event.actorName ? t("admin.trailBy", { name: event.actorName }) : null,
                      event.fleetName,
                      event.ipAddress,
                    ])}
                  </span>
                  {event.reason ? (
                    <span className="text-ink text-sm">
                      {t("admin.trailReason", { reason: event.reason })}
                    </span>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
          <div className="flex flex-wrap gap-4 pt-3">
            {before ? (
              <TextLink href="/admin/security" standalone>
                {t("admin.trailNewest")}
              </TextLink>
            ) : null}
            {older ? (
              <TextLink
                href={hrefWith("/admin/security", { before: older.toISOString() })}
                standalone
              >
                {t("admin.trailOlder")}
              </TextLink>
            ) : null}
          </div>
        </CardBody>
      </Card>
    </Page>
  );
}
