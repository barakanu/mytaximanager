import { getTranslations } from "next-intl/server";
import type { partnerPosition } from "@mtm/domain";
import { CurrencyName, Money, Percent } from "@/components/domain/money";
import { SectionHeader } from "@/components/ui/page";
import { Stat } from "@/components/ui/stat";
import { Tally, TallyBody, TallyRow } from "@/components/ui/tally";

/** The reader's own place in the capital, as the domain computes it. */
type Position = ReturnType<typeof partnerPosition>;

/**
 * The partner's own place in the capital.
 *
 * As the page's lead — for a partner, who opens the screen for it — the
 * share of the net worth is the one emphasised tile, and the three figures it
 * is made of follow it in a row. Lower down the page, for a manager who
 * happens to have contributed, the same four figures sit in a card.
 */
export async function MyPosition({
  position,
  lead = false,
}: {
  position: Position;
  lead?: boolean;
}) {
  const t = await getTranslations("capital");
  if (lead) {
    return (
      <section
        className="flex flex-col gap-3"
        aria-label={t("myPosition")}
        data-testid="my-position"
      >
        <Stat
          emphasis
          label={t("myNetWorthShare")}
          value={<Money amount={position.netWorthShare} />}
          help={t("myNetWorthShareHelp")}
          hint={t("myPositionHelp")}
        />
        <Tally head={{ label: t("myPosition"), amount: <CurrencyName /> }}>
          <TallyBody>
            <TallyRow
              label={t("myContributed")}
              note={<Percent value={position.share} />}
              amount={<Money amount={position.contributed} bare />}
            />
            <TallyRow label={t("myPaidOut")} amount={<Money amount={position.paidOut} bare />} />
          </TallyBody>
        </Tally>
      </section>
    );
  }
  return (
    <section className="flex flex-col gap-3" data-testid="my-position">
      <SectionHeader title={t("myPosition")} description={t("myPositionHelp")} />
      <Tally head={{ label: t("myPosition"), amount: <CurrencyName /> }}>
        <TallyBody>
          <TallyRow
            label={t("myContributed")}
            note={<Percent value={position.share} />}
            amount={<Money amount={position.contributed} bare />}
          />
          <TallyRow label={t("myPaidOut")} amount={<Money amount={position.paidOut} bare />} />
          <TallyRow
            label={t("myNetWorthShare")}
            help={t("myNetWorthShareHelp")}
            amount={<Money amount={position.netWorthShare} bare />}
          />
        </TallyBody>
      </Tally>
    </section>
  );
}
