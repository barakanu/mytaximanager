import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { isRecentlyReauthenticated, operatorRoster, platformStatus } from "@mtm/services";
import { requirePlatformOperator } from "@/lib/session";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Notice, Page, PageHeader } from "@/components/ui/page";
import { Fact, FactList } from "@/components/ui/stat";
import { TextLink } from "@/components/ui/text-link";
import { joinParts } from "@/components/domain/row-parts";
import { adminAccountHref } from "@/lib/routes";
import { getBuildInfo } from "@/lib/build-info";
import {
  grantOperatorAsOperator,
  revokeOperatorAsOperator,
  sendTestMailAsOperator,
} from "@/app/actions/support";
import { OperatorActForm, TestMailForm } from "@/features/platform/operator-act-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin");
  return { title: t("platformTitle") };
}

/** A backup older than this reads as late: a nightly run, plus slack. */
const BACKUP_LATE_HOURS = 26;

/**
 * What the platform is made of and whether it is keeping up, read-only — the
 * release it runs, its database and migrations, its scheduled jobs, its last
 * backup — the relay tested by one tap, and who runs the platform.
 */
export default async function AdminPlatformPage() {
  const operator = await requirePlatformOperator();
  const t = await getTranslations();
  const format = await getFormatter();
  const [status, operators] = await Promise.all([
    platformStatus(operator.id),
    operatorRoster(operator.id),
  ]);
  const build = getBuildInfo();
  const reauth = isRecentlyReauthenticated(operator.reauthenticatedAt);
  const backupLate =
    !status.backup || Date.now() - status.backup.at.getTime() > BACKUP_LATE_HOURS * 3_600_000;
  const megabytes = (bytes: number) =>
    format.number(bytes / 1_048_576, { maximumFractionDigits: 1 });

  return (
    <Page width="medium">
      <PageHeader title={t("admin.platformTitle")} description={t("admin.platformLead")} />

      <Card>
        <CardHeader title={t("admin.platformFacts")} />
        <CardBody>
          <FactList>
            <Fact
              label={t("admin.release")}
              value={joinParts(t("common.separator"), [build.version, build.commitShort])}
            />
            <Fact
              label={t("admin.database")}
              value={t("admin.databaseSize", { size: megabytes(status.databaseBytes) })}
            />
            <Fact
              label={t("admin.migrations")}
              value={joinParts(t("common.separator"), [
                t("admin.migrationsApplied", { count: status.migrationsApplied }),
                status.lastMigration,
              ])}
            />
            <Fact
              label={t("admin.population")}
              value={joinParts(t("common.separator"), [
                t("admin.fleetsCount", { count: status.fleets }),
                t("admin.accountsCount", { count: status.activeAccounts }),
                t("admin.sessionsCount", { count: status.openSessions }),
              ])}
            />
            <Fact
              label={t("admin.lastBackup")}
              value={
                status.backup ? (
                  <span className="flex flex-wrap items-center gap-x-3">
                    {joinParts(t("common.separator"), [
                      format.dateTime(status.backup.at, "instantShortWithTime"),
                      status.backup.bytes === null
                        ? null
                        : t("admin.databaseSize", { size: megabytes(status.backup.bytes) }),
                    ])}
                    {backupLate ? <Badge tone="critical">{t("admin.backupLate")}</Badge> : null}
                  </span>
                ) : (
                  t("admin.backupUnknown")
                )
              }
            />
          </FactList>
          {status.migrationsUnfinished > 0 ? (
            <Notice tone="critical">
              {t("admin.migrationsUnfinished", { count: status.migrationsUnfinished })}
            </Notice>
          ) : null}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t("admin.jobsTitle")} description={t("admin.jobsLead")} />
        <CardBody>
          {status.jobs.length === 0 ? (
            <p className="text-ink-muted text-sm">{t("admin.jobsEmpty")}</p>
          ) : (
            <ul className="flex flex-col gap-2" data-testid="platform-jobs">
              {status.jobs.map((job) => (
                <li key={job.jobName} className="flex flex-wrap items-baseline gap-x-3">
                  <span className="font-mono text-sm">{job.jobName}</span>
                  <span className="text-ink-muted text-sm">
                    {job.lastSucceededAt
                      ? t("admin.jobSucceeded", {
                          time: format.dateTime(job.lastSucceededAt, "instantShortWithTime"),
                        })
                      : t("admin.jobNever")}
                  </span>
                  {job.failing > 0 ? (
                    <Badge tone="critical">{t("admin.jobFailing", { count: job.failing })}</Badge>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title={t("admin.mailTitle")} description={t("admin.mailLead")} />
        <CardBody>
          <TestMailForm action={sendTestMailAsOperator} />
        </CardBody>
      </Card>

      <section className="flex flex-col gap-3" data-testid="operators">
        <h2 className="text-lg font-semibold">{t("admin.operatorsTitle")}</h2>
        <p className="text-ink-faint text-sm">{t("admin.operatorsLead")}</p>
        <ul className="flex flex-col gap-3">
          {operators.map((entry) => (
            <li key={entry.userId} className="flex flex-col gap-2">
              <span className="flex flex-wrap items-baseline gap-x-3">
                <TextLink href={adminAccountHref(entry.userId)}>{entry.name}</TextLink>
                <span className="text-ink-muted text-sm">
                  {joinParts(t("common.separator"), [
                    entry.email ?? entry.username,
                    t("admin.operatorSince", { date: format.dateTime(entry.since, "dayLong") }),
                  ])}
                </span>
                {entry.isActive ? null : <Badge tone="neutral">{t("admin.accountInactive")}</Badge>}
              </span>
              {entry.userId === operator.id ? null : (
                <OperatorActForm
                  action={revokeOperatorAsOperator}
                  accountId={entry.userId}
                  summary={t("admin.operatorRevoke")}
                  help={t("admin.operatorRevokeHelp", { name: entry.name })}
                  submit={t("admin.operatorRevokeSubmit")}
                  tone="danger"
                  reauth={reauth}
                  testId={`revoke-${entry.userId}`}
                />
              )}
            </li>
          ))}
        </ul>
        <OperatorActForm
          action={grantOperatorAsOperator}
          summary={t("admin.operatorGrant")}
          help={t("admin.operatorGrantHelp")}
          submit={t("admin.operatorGrantSubmit")}
          identifier
          reauth={reauth}
          testId="grant-operator"
        />
      </section>
    </Page>
  );
}
