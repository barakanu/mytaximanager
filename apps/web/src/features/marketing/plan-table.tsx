import { getLocale, getTranslations } from "next-intl/server";
import { PLANS, formatMoney, priceFor, type PlanTerms } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { FigureTable } from "@/components/ui/figure-table";

const FRANCS = { code: "XOF", minorUnitExponent: 0 } as const;

/**
 * The prices, one row per plan: how many motorcycles it covers, the month and
 * the year.
 *
 * A table rather than three cards to choose between, because nobody chooses:
 * the number of motorcycles in service picks the plan, and every plan holds
 * the whole product. Three cards with a button each offered a choice that did
 * not exist, and the one drawn as the favourite wore the accent the primary
 * action keeps for itself.
 */
export async function PlanTable() {
  const t = await getTranslations();
  const locale = await getLocale();
  const price = (amount: number) => formatMoney(amount, FRANCS, locale);
  const range = (terms: PlanTerms, index: number) => {
    const from = index === 0 ? 1 : (PLANS[index - 1]!.upToMotorcycles ?? 0) + 1;
    return terms.upToMotorcycles === null
      ? t("marketing.planFrom", { from })
      : t("marketing.planRange", { from, to: terms.upToMotorcycles });
  };
  return (
    <FigureTable
      caption={t("marketing.pricingHeading")}
      rowHeaderLabel={t("marketing.planColumn")}
      rows={PLANS.map((terms, index) => ({ terms, index }))}
      rowKey={({ terms }) => terms.plan}
      rowTestId={({ terms }) => `plan-${terms.plan}`}
      rowHeader={({ terms, index }) => (
        <span className="flex flex-col">
          <span className="text-ink text-base font-semibold">
            {enumLabel(t, "subscriptionPlan", terms.plan)}
          </span>
          <span className="text-ink-muted">{range(terms, index)}</span>
        </span>
      )}
      columns={[
        {
          key: "month",
          header: t("marketing.perMonth"),
          cell: ({ terms }) => (
            <span className="text-base font-semibold">{price(terms.monthly)}</span>
          ),
        },
        {
          key: "year",
          header: t("marketing.perYear"),
          cell: ({ terms }) => price(priceFor(terms.plan, 12)),
        },
      ]}
      testId="plans"
      className="max-w-2xl"
    />
  );
}
