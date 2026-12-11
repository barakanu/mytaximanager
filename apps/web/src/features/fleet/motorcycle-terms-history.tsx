import { getFormatter, getTranslations } from "next-intl/server";
import type { MotorcycleRecord } from "@mtm/services";
import { Money } from "@/components/domain/money";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { EntityChangeHistory } from "@/features/audit/entity-change-history";
import { formatDay } from "@/lib/day";

/**
 * What a motorcycle was asked for, from which day, the latest first: the daily target and maintenance share each day
 * was read at. Folded under its facts, and only once there is more than the
 * first terms to show — each set with its trail, so a mistaken change is
 * reverted where it is read.
 */
export async function MotorcycleTermsHistory({
  motorcycle,
  canManage,
}: {
  motorcycle: MotorcycleRecord;
  canManage: boolean;
}) {
  if (motorcycle.terms.length < 2) return null;
  const t = await getTranslations();
  const format = await getFormatter();
  return (
    <LazyDisclosure
      tone="quiet"
      icon="calendar"
      summary={t("motorcycle.termsHistory")}
      testId="terms-history"
    >
      <ul className="flex flex-col gap-3 text-sm">
        {motorcycle.terms.map((terms) => (
          <li key={terms.id} className="flex flex-col gap-1" data-testid="terms-row">
            <span className="text-ink flex flex-wrap gap-x-4">
              <span className="text-ink-muted">
                {t("motorcycle.termsSince", { date: formatDay(format, terms.startsOn) })}
              </span>
              <span>
                {t("common.labelled", { label: t("field.dailyTarget") })}{" "}
                <Money amount={terms.dailyTarget} />
              </span>
              <span>
                {t("common.labelled", { label: t("field.maintenanceShare") })}{" "}
                <Money amount={terms.maintenanceShare} />
              </span>
            </span>
            <EntityChangeHistory
              entityType="MotorcycleTerms"
              entityId={terms.id}
              canRevert={canManage}
            />
          </li>
        ))}
      </ul>
    </LazyDisclosure>
  );
}
