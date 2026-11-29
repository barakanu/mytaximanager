import Link from "next/link";
import { useTranslations } from "next-intl";
import { takingsCostAccount, type DayEntry } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { Money } from "@/components/domain/money";
import { Plate } from "@/components/domain/plate";
import { Badge } from "@/components/ui/badge";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { driverName } from "@/lib/names";
import { revenueHref } from "@/lib/routes";
import { MOTORCYCLE_STATUS_TONE } from "@/lib/status-tone";
import { CardBadge } from "@/features/today/card/card-badge";
import type { DayRow } from "@/features/today/day-row";
import { TakingsAside } from "@/features/today/takings-aside";
import type { CardState } from "@/features/today/use-day-entries";

/**
 * The day once it is settled, folded to one row: who rode, what came in, and
 * the state the entry is in.
 *
 * The shape of a `RecordRow`, because that is what it is — a record with a
 * page of its own — drawn inline rather than through the component, which is
 * a list item and this is a card that still holds the driver's advance below
 * the row. What the driver paid back on an advance that day reads beside the
 * takings: carved out of the money handed over, or collected on its own.
 * Once the server has the entry the row opens the record's page,
 * where the receipt, the author, a correction and a void live; a recorded
 * card used to carry all four under its figure, and a fleet of six ran to
 * five screens on a phone. An entry still on the device has no page yet, and
 * the row says so in place of a link.
 *
 * Reads and nothing more, which is why it may be its own component — unlike
 * the form, whose fields have to survive this branch taking its place while
 * an entry is in flight.
 */
export function RecordedDay({
  row,
  settled,
  state,
  titleId,
  money,
}: {
  row: DayRow;
  settled: DayEntry;
  state: CardState;
  titleId: string;
  /** An amount as text, as the card prints it. */
  money: (minorUnits: number) => string;
}) {
  const t = useTranslations();
  const shortfall = row.dailyTarget - settled.amount;
  const href = state.kind === "recorded" && row.recorded ? revenueHref(row.recorded.id) : null;

  const body = (
    <>
      <span className="min-w-0 flex-1">
        <h2 id={titleId} className="text-ink flex min-w-0 items-center gap-3">
          <Plate number={row.number} />
          <span className="truncate text-sm font-medium">
            {row.driver ? driverName(row.driver.name, t) : t("today.noDriver")}
          </span>
        </h2>
        <span className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 pl-[2.625rem] text-xs">
          <CardBadge state={state} />
          {row.status !== "ACTIVE" ? (
            <Badge tone={MOTORCYCLE_STATUS_TONE[row.status]}>
              {enumLabel(t, "motorcycleStatus", row.status)}
            </Badge>
          ) : null}
          {settled.reason ? (
            <Badge tone="warning">{enumLabel(t, "shortfallReason", settled.reason)}</Badge>
          ) : null}
          {settled.arrears ? (
            <span className="text-ink-faint" data-testid="shortfall-owed">
              {t("today.shortfallOwed", { amount: money(settled.arrears) })}
            </span>
          ) : null}
          {shortfall > 0 && settled.amount > 0 ? (
            <span className="text-ink-faint">
              {t("today.shortOfTarget", { amount: money(shortfall) })}
            </span>
          ) : null}
          {row.recorded ? (
            <TakingsAside
              amount={settled.amount}
              maintenanceShare={row.recorded.maintenanceShare}
              money={money}
            />
          ) : null}
          {settled.takingsCost ? (
            <span className="text-ink-muted" data-testid="takings-cost-recorded">
              {t("takingsCost.recorded", {
                amount: money(settled.takingsCost.amount),
                category: enumLabel(t, "expenseCategory", settled.takingsCost.category),
                account: enumLabel(t, "account", takingsCostAccount(settled.takingsCost.category)),
              })}
            </span>
          ) : null}
          {settled.retention ? (
            <span
              className="text-ink-muted"
              data-testid="retention-recorded"
              data-account={settled.retention.account}
            >
              {t("retention.recorded", {
                amount: money(settled.retention.amount),
                account: enumLabel(t, "account", settled.retention.account),
              })}
            </span>
          ) : null}
          {row.repaidApart > 0 ? (
            <span className="text-ink-muted" data-testid="repaid-apart">
              {t("retention.repaidApart", { amount: money(row.repaidApart) })}
            </span>
          ) : null}
          {row.uninsured && row.owed.kind !== "STOOD_DOWN" ? (
            <span
              className="text-critical inline-flex items-center gap-1 font-medium"
              data-testid={`uninsured-${row.number}`}
            >
              <Icon name="alert" size="1.1em" />
              {t("today.uninsured")}
            </span>
          ) : null}
          {row.uncoveredRider && row.owed.kind !== "STOOD_DOWN" ? (
            <span
              className="text-critical inline-flex items-center gap-1 font-medium"
              data-testid={`uncovered-rider-${row.number}`}
            >
              <Icon name="alert" size="1.1em" />
              {t("today.uncoveredRider")}
            </span>
          ) : null}
          {settled.note ? <span className="text-ink-muted truncate">{settled.note}</span> : null}
        </span>
      </span>
      <span className="text-ink shrink-0 text-right text-sm font-semibold tabular-nums">
        {settled.amount > 0 ? (
          <Money amount={settled.amount} />
        ) : (
          <span className="text-ink-faint font-normal">{t("today.noRevenue")}</span>
        )}
      </span>
      {href ? (
        <span className="text-ink-faint -mr-1 flex shrink-0 items-center gap-1 text-xs">
          <span className="hidden sm:inline">{t("today.details")}</span>
          <Icon name="chevronRight" size="1.1rem" />
        </span>
      ) : null}
    </>
  );

  const shape = "flex min-h-14 items-center gap-3 py-3 pr-3 pl-4";

  return href ? (
    <Link
      href={href}
      data-testid="open-record"
      className={cn(
        shape,
        "hover:bg-fill focus-visible:ring-accent-strong rounded-[inherit] transition-colors focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset",
      )}
    >
      {body}
    </Link>
  ) : (
    <div className={shape}>{body}</div>
  );
}
