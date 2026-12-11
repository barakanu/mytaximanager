import { getTranslations } from "next-intl/server";
import type { ContributionRecord } from "@mtm/services";
import { EmptyState, SectionHeader } from "@/components/ui/page";
import { RecordList } from "@/components/ui/record-row";
import { type CapitalLists, LIST_LIMIT, type ShownList } from "./capital-lists";
import { ContributionRow } from "./contribution-row";
import { ListFoot } from "./list-foot";

/**
 * Every apport, most recent first, cancelled ones included: each a row that
 * opens the record, where it is documented, corrected or cancelled.
 */
export async function ContributionsSection({
  contributions,
  lists,
}: {
  contributions: ShownList<ContributionRecord>;
  lists: CapitalLists;
}) {
  const t = await getTranslations();
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader
        title={t("contribution.many")}
        description={
          contributions.cutAt === undefined
            ? undefined
            : t("common.mostRecent", { count: contributions.cutAt })
        }
      />
      {contributions.rows.length === 0 ? (
        <EmptyState title={t("contribution.noneTitle")} />
      ) : (
        <RecordList label={t("contribution.many")} testId="contributions">
          {contributions.rows.map((contribution, index) => (
            <ContributionRow
              key={contribution.id}
              contribution={contribution}
              anchor={lists.anchorIn === "contributions" && index === LIST_LIMIT}
            />
          ))}
        </RecordList>
      )}
      <ListFoot
        list={contributions}
        every={lists.every("contributions")}
        showAll={lists.showAll("contributions")}
        latest={lists.latest("contributions")}
      />
    </section>
  );
}
