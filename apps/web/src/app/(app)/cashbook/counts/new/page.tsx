import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Account, addDays, membersOf } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { bookBalanceThrough, calendarBounds, liveCashCount } from "@mtm/services";
import { FormPage } from "@/components/layout/form-page";
import { Segmented } from "@/components/ui/segmented";
import { StepLinks } from "@/components/ui/step-links";
import { CashCountForm } from "@/features/cashbook/cash-count-form";
import { formatDay } from "@/lib/day";
import { cashCountHref, newCashCountHref } from "@/lib/routes";
import { firstParam, resolveDayParam } from "@/lib/search-params";
import { requireManagerPage } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("cashbook");
  return { title: t("newCount") };
}

/**
 * Counting one account on one day.
 *
 * The day and the account are chosen before the figure is typed, so the
 * balance on the form is the one the count will be judged against. A day
 * that already has a live count opens that count: a second one is a
 * correction of it, made from its page.
 */
export default async function NewCashCountPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireManagerPage("/cashbook");
  const params = await searchParams;
  const [{ today, start }, t, format] = await Promise.all([
    calendarBounds(),
    getTranslations(),
    getFormatter(),
  ]);
  const day = resolveDayParam(params.day, today, start);
  const requested = firstParam(params.account);
  const account = membersOf(Account).find((value) => value === requested) ?? Account.CASH;
  // The balance is the one the count's writer reads, not the cash book's: the
  // two part where a line about the day was posted, or taken back, after it.
  const [existing, bookBalance] = await Promise.all([
    liveCashCount(account, day),
    bookBalanceThrough(account, day),
  ]);
  if (existing) redirect(cashCountHref(existing.id));

  const previous = day > start ? addDays(day, -1) : null;
  const next = day < today ? addDays(day, 1) : null;

  return (
    <FormPage
      title={t("cashbook.newCount")}
      description={t("cashbook.countHelp")}
      back={{ href: "/cashbook", screen: t("nav.cashbook") }}
      aside={
        // Each control as wide as what it says: stretched to the column, the
        // day's box drew an empty cell after its second arrow.
        <div className="flex flex-col items-start gap-3">
          <StepLinks
            previous={{
              ...(previous ? { href: newCashCountHref(previous, account) } : {}),
              label: t("today.previousDay"),
              testId: "count-previous-day",
            }}
            next={{
              ...(next ? { href: newCashCountHref(next, account) } : {}),
              label: t("today.nextDay"),
              testId: "count-next-day",
            }}
            period={formatDay(format, day, "dayFull")}
          />
          {/* The cash book's own control for an account: the one chosen is the
              one printed on the sheet, not a second button the colour of the
              form's submit. */}
          <Segmented
            label={t("field.account")}
            options={membersOf(Account).map((value) => ({
              key: value,
              href: newCashCountHref(day, value),
              label: enumLabel(t, "account", value),
              current: value === account,
            }))}
          />
        </div>
      }
    >
      <CashCountForm day={day} account={account} bookBalance={bookBalance} />
    </FormPage>
  );
}
