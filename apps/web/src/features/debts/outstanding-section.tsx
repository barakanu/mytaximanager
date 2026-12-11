import { type BusinessDay, isDueSoon } from "@mtm/domain";
import type { OutstandingList } from "@mtm/services";
import { SectionHeader } from "@/components/ui/page";
import { useFleetTerms } from "@/lib/use-fleet-terms";
import { RecordList } from "@/components/ui/record-row";
import { DebtRow } from "./debt-row";

/**
 * One side of what is owed — the supplier balances or the driver advances —
 * in the order the service ranked it: late first, then the largest balance.
 * Nothing is drawn for an empty side.
 *
 * The heading carries no total: the tile above the lists is that total, under
 * the same name, and with one debt open a phone read "200 000 FCFA" three
 * times in one screen — the tile, the heading, the row.
 */
export function OutstandingSection({
  list,
  title,
  day,
  testId,
}: {
  list: OutstandingList;
  title: string;
  day: BusinessDay;
  testId: string;
}) {
  const { settings } = useFleetTerms();
  if (list.debts.length === 0) return null;
  return (
    <section className="flex flex-col gap-3" data-testid={testId}>
      <SectionHeader title={title} />
      <RecordList label={title}>
        {list.debts.map((debt) => (
          <DebtRow
            key={debt.id}
            debt={debt}
            day={day}
            flagged={isDueSoon(debt.standing, settings.debtSoonDays)}
          />
        ))}
      </RecordList>
    </section>
  );
}
