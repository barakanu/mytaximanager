import { getTranslations } from "next-intl/server";
import { fleetRecovery, type MotorcycleProfitability } from "@mtm/domain";
import { Percent } from "@/components/domain/money";
import { Stat } from "@/components/ui/stat";
import { recoveryTone } from "@/lib/quality";

/**
 * How much of what the fleet cost to put on the road it has paid back: the
 * one figure drawn large, with how many motorcycles are paid off under it.
 * The two sums it divides are the total line of the table that follows.
 */
export async function FleetHeadline({ report }: { report: readonly MotorcycleProfitability[] }) {
  const t = await getTranslations("profitability");
  const { rate, recoveredCount } = fleetRecovery(report);

  return (
    <Stat
      label={t("fleetRecoveryRate")}
      value={<Percent value={rate} />}
      hint={t("recoveredCount", { count: recoveredCount })}
      help={t("recoveryHelp")}
      tone={recoveryTone(rate)}
      emphasis
    />
  );
}
