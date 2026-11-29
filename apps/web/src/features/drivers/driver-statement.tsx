import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import {
  type BusinessDay,
  addDays,
  businessDayToDate,
  endOfMonth,
  endOfWeek,
  startOfMonth,
  isFleetManager,
  startOfWeek,
} from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { driverStatement } from "@mtm/services";
import { Money } from "@/components/domain/money";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/page";
import { Plate } from "@/components/domain/plate";
import { ShareText } from "@/components/ui/share-text";
import { formatDay } from "@/lib/day";
import { driverStatementText } from "@/lib/driver-text";
import { driverHref, hrefWith, withHash } from "@/lib/routes";
import { driverWording } from "@/lib/statement-wording";
import { cn } from "@/lib/cn";
import type { SignedInUser } from "@/lib/session";

/** The periods a statement is sent for, by their word in the URL (`releve`). */
const SPANS = ["week", "last-week", "month"] as const;
export type StatementSpan = (typeof SPANS)[number];

/** The span the URL asks for, this week when it asks for none it knows. */
export function statementSpan(raw: string | undefined): StatementSpan {
  return SPANS.find((span) => span === raw) ?? "week";
}

/** The days a span covers, up to today: a week or a month runs to today, last week whole. */
export function spanBounds(span: StatementSpan, today: BusinessDay) {
  if (span === "month") return { from: startOfMonth(today), to: today };
  if (span === "last-week") {
    const lastWeek = addDays(startOfWeek(today), -1);
    return { from: startOfWeek(lastWeek), to: endOfWeek(lastWeek) };
  }
  return { from: startOfWeek(today), to: today };
}

const SPAN_LABELS = {
  week: "driver.statementThisWeek",
  "last-week": "driver.statementLastWeek",
  month: "driver.statementThisMonth",
} as const;

/**
 * What a driver handed over, day by day, and what they still owe — the
 * account the manager sends them, copied or opened in WhatsApp on their own
 * number. Short days say why; the total says against what was expected.
 */
export async function DriverStatementCard({
  actor,
  driverId,
  span,
  today,
}: {
  actor: SignedInUser;
  driverId: string;
  span: StatementSpan;
  today: BusinessDay;
}) {
  const { from, to } = spanBounds(span, today);
  const [statement, t, format, wording] = await Promise.all([
    driverStatement(actor, driverId, from, to),
    getTranslations(),
    getFormatter(),
    driverWording(),
  ]);
  const text = driverStatementText(statement, wording);
  const end = span === "month" ? endOfMonth(today) : to;

  return (
    <Card data-testid="driver-statement" id="statement" className="scroll-mt-20">
      <CardHeader title={t("driver.statementTitle")} description={t("driver.statementLead")} />
      <CardBody className="flex flex-col gap-4">
        <nav className="flex flex-wrap gap-1" aria-label={t("driver.statementTitle")}>
          {SPANS.map((option) => (
            <Link
              key={option}
              href={withHash(hrefWith(driverHref(driverId), { releve: option }), "statement")}
              aria-current={option === span ? "page" : undefined}
              data-testid={`statement-span-${option}`}
              className={cn(
                "rounded-control inline-flex min-h-11 items-center px-3 text-sm",
                option === span ? "bg-fill text-ink font-medium" : "text-ink-muted",
              )}
            >
              {t(SPAN_LABELS[option])}
            </Link>
          ))}
        </nav>
        <p className="text-ink-faint text-xs">
          {format.dateTimeRange(businessDayToDate(from), businessDayToDate(end), "dayLong")}
        </p>

        {statement.days.length === 0 ? (
          <EmptyState compact title={t("driver.statementNoDays")} />
        ) : (
          <ul className="divide-line flex flex-col divide-y" data-testid="statement-days">
            {statement.days.map((day) => (
              <li
                key={`${day.day}-${day.motorcycleNumber}`}
                className="flex min-h-11 items-center gap-3 py-2"
              >
                <span className="text-ink-muted w-24 shrink-0 text-sm">
                  {formatDay(format, day.day, "dayShortWeekday")}
                </span>
                <Plate number={day.motorcycleNumber} />
                <span className="text-ink-faint min-w-0 flex-1 truncate text-xs">
                  {day.reason ? enumLabel(t, "shortfallReasonShort", day.reason) : null}
                </span>
                <span className="text-ink text-sm font-medium tabular-nums">
                  <Money amount={day.amount} />
                </span>
              </li>
            ))}
          </ul>
        )}

        <dl className="grid grid-cols-3 gap-3">
          <div className="flex flex-col gap-1">
            <dt className="text-ink-faint text-xs">{t("driver.statementPaid")}</dt>
            <dd className="text-ink font-semibold tabular-nums" data-testid="statement-paid">
              <Money amount={statement.paid} />
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-ink-faint text-xs">{t("driver.statementExpected")}</dt>
            <dd className="text-ink tabular-nums">
              <Money amount={statement.expected} />
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-ink-faint text-xs">{t("driver.statementOwes")}</dt>
            <dd className="text-ink tabular-nums" data-testid="statement-owes">
              {statement.owes ? (
                <Money amount={statement.owes.outstanding} />
              ) : (
                t("driver.statementOwesNothing")
              )}
            </dd>
          </div>
        </dl>

        {isFleetManager(actor.role) ? (
          <div className="flex flex-col gap-2">
            <ShareText
              text={text}
              phone={statement.phone}
              label={t("driver.statementCopy")}
              copiedLabel={t("common.copied")}
              failedLabel={t("common.copyFailed")}
              selectAndCopyLabel={t("common.selectAndCopy")}
              whatsappLabel={t("driver.statementSend")}
              testId="driver-statement-share"
            />
            {statement.phone ? null : (
              <p className="text-ink-faint text-xs">{t("driver.statementNoPhone")}</p>
            )}
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
