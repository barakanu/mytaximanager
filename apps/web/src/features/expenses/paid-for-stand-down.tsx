import { getFormatter, getTranslations } from "next-intl/server";
import { type StandDownReason, dateToBusinessDay } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { Money } from "@/components/domain/money";
import { Fact } from "@/components/ui/stat";
import { TextLink } from "@/components/ui/text-link";
import { formatDay } from "@/lib/day";
import { standDownsHref } from "@/lib/routes";

/**
 * On an expense's page, the immobilisation it paid for: a way to it on the
 * motorcycle's page, and what every cost naming it adds up to so far.
 */
export async function PaidForStandDown({
  motorcycleId,
  standDown,
  spent,
}: {
  motorcycleId: string;
  standDown: {
    readonly reason: string;
    readonly startsOn: Date;
    readonly endsOn: Date | null;
  };
  /** The live costs naming it, this one included. */
  spent: number;
}) {
  const t = await getTranslations();
  const format = await getFormatter();
  // Text under a CHECK allowing exactly the domain's reasons.
  const reason = enumLabel(t, "standDownReason", standDown.reason as StandDownReason);
  const from = formatDay(format, dateToBusinessDay(standDown.startsOn));
  const label = standDown.endsOn
    ? t("expense.standDownOptionEnded", {
        reason,
        from,
        to: formatDay(format, dateToBusinessDay(standDown.endsOn)),
      })
    : t("expense.standDownOption", { reason, from });
  return (
    <Fact
      label={t("expense.paidFor")}
      value={
        <span className="flex flex-col gap-1">
          <TextLink href={standDownsHref(motorcycleId)} data-testid="paid-for-stand-down">
            {label}
          </TextLink>
          <span className="text-ink-faint text-xs">
            {t("common.labelled", { label: t("standDown.spent") })} <Money amount={spent} />
          </span>
        </span>
      }
      tone="muted"
    />
  );
}
