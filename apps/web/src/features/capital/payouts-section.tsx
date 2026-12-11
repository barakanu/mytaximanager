import { getTranslations } from "next-intl/server";
import type { PayoutRecord } from "@mtm/services";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState, SectionHeader } from "@/components/ui/page";
import { RecordList } from "@/components/ui/record-row";
import { type CapitalLists, LIST_LIMIT, type ShownList } from "./capital-lists";
import { ListFoot } from "./list-foot";
import { PayoutRow } from "./payout-row";

/**
 * The distributions, most recent first, recorded from the list's own header:
 * a payout is the manager's to record, and the list is where it is looked for.
 */
export async function PayoutsSection({
  payouts,
  lists,
  isManager,
}: {
  payouts: ShownList<PayoutRecord>;
  lists: CapitalLists;
  isManager: boolean;
}) {
  const t = await getTranslations();
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader
        title={t("payout.recent")}
        description={
          payouts.cutAt === undefined ? undefined : t("common.mostRecent", { count: payouts.cutAt })
        }
        help={t("payout.help")}
        action={
          isManager ? (
            <ButtonLink
              href="/capital/payouts/new"
              variant="secondary"
              size="sm"
              icon="plus"
              data-testid="new-payout"
            >
              {t("payout.record")}
            </ButtonLink>
          ) : undefined
        }
      />
      {payouts.rows.length === 0 ? (
        // No action of its own: the section's heading, one line up, already
        // offers it, and the same button twice in a row read as two things.
        <EmptyState title={t("payout.none")} />
      ) : (
        <RecordList label={t("payout.recent")} testId="payouts">
          {payouts.rows.map((payout, index) => (
            <PayoutRow
              key={payout.id}
              payout={payout}
              anchor={lists.anchorIn === "payouts" && index === LIST_LIMIT}
            />
          ))}
        </RecordList>
      )}
      <ListFoot
        list={payouts}
        every={lists.every("payouts")}
        showAll={lists.showAll("payouts")}
        latest={lists.latest("payouts")}
      />
    </section>
  );
}
