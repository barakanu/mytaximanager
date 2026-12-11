import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { isFleetManager } from "@mtm/domain";
import {
  closingWindow,
  calendarBounds,
  currentClosing,
  fleetBillingView,
  isRecentlyReauthenticated,
} from "@mtm/services";
import { requireUser } from "@/lib/session";
import { Card, CardBody } from "@/components/ui/card";
import { DangerZone } from "@/components/ui/danger-zone";
import { Notice, Page, PageHeader } from "@/components/ui/page";
import { TextLink } from "@/components/ui/text-link";
import { PeriodClosingForm } from "@/features/settings/period-closing-form";
import { formatDay } from "@/lib/day";
import { accountName } from "@/lib/names";
import { monthHref } from "@/lib/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("nav");
  return { title: t("closing") };
}

/**
 * The closing of the books, on a page of its own under Money.
 *
 * The month's statement leads here; this page leads back to the month. A
 * partner reads how far the books are closed; the closing itself is the
 * manager's, behind a danger zone mounted only once opened, because the form
 * computes a preview of what it freezes as soon as it exists.
 */
export default async function ClosingPage() {
  const user = await requireUser();
  const billing = await fleetBillingView(user.fleetId);
  const mayWrite = isFleetManager(user.role) && (billing?.mayWrite ?? false);
  const [t, format, closing, { today, start }] = await Promise.all([
    getTranslations(),
    getFormatter(),
    currentClosing(),
    calendarBounds(),
  ]);
  // The days a closing may run through, or none: the services' rule.
  const closable = mayWrite ? closingWindow(closing, today, start) : null;

  return (
    <Page width="narrow">
      <PageHeader place="/closing" title={t("nav.closing")} description={t("closing.help")} />

      <Card data-testid="closing-card">
        <CardBody className="flex flex-col gap-4">
          {closing ? (
            <Notice tone="info">
              {t("closing.closedThrough", {
                date: formatDay(format, closing.closedThrough, "dayLong"),
              })}{" "}
              {closing.closedBy
                ? t("closing.closedBy", {
                    name: accountName(closing.closedBy.name, t),
                    date: format.dateTime(closing.closedAt, "instantLong"),
                  })
                : null}
              {closing.note ? <span className="mt-1 block text-sm">{closing.note}</span> : null}
            </Notice>
          ) : (
            <p className="text-ink-faint text-sm">{t("closing.none")}</p>
          )}
          {/* The month's statement is the page you read before you freeze it. */}
          <TextLink
            href={monthHref(closing?.closedThrough ?? today)}
            standalone
            data-testid="closing-read-month"
          >
            {t("closing.readMonth")}
          </TextLink>
          {closable ? (
            <DangerZone summary={t("closing.openForm")} testId="closing-disclosure">
              <PeriodClosingForm
                today={today}
                earliest={closable.earliest}
                latest={closable.latest}
                reauthConfirmed={isRecentlyReauthenticated(user.reauthenticatedAt)}
                ownerId={user.id}
              />
            </DangerZone>
          ) : null}
        </CardBody>
      </Card>
    </Page>
  );
}
