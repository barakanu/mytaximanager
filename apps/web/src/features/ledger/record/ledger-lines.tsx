import { useFormatter, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { RecordList, RecordRow } from "@/components/ui/record-row";
import { Joined } from "@/components/domain/row-parts";
import { Money } from "@/components/domain/money";
import { enumLabel } from "@mtm/platform/i18n";

/**
 * The lines one record put in the journal: which account each moved, on which
 * day, by how much.
 *
 * A day's takings split between the cash box and the maintenance fund, an
 * expense comes out of one or the other, and until now a record's page said
 * only the total: a partner checking the fund's balance against the takings
 * had to open the journal to see what went where.
 *
 * Only the record's own legs are listed. A void's reversing lines keep the
 * record's link, and shown beside the legs they cancel a voided day read
 * "+X +Y −X −Y" and said nothing of why. The correction is the `VoidedNote`
 * the page shows with them — when, by whom, for what reason — and a reversed
 * leg is struck through here. A leg posted on a later day than the one it is
 * about says so, as the journal does.
 *
 * Each leg is a `RecordRow` with no link — the account, the day, the amount —
 * so the lines read the way every other list of money on the page reads.
 *
 * Rendered on the server: read, never interacted with.
 */

export interface LedgerLine {
  readonly id: string;
  readonly account: "CASH" | "MAINTENANCE_FUND";
  readonly amount: number;
  /** The day the line is posted on. */
  readonly date: Date;
  /** The day it is about, when that day was already closed when it was posted. */
  readonly occurredOn: Date | null;
  readonly reversesId: string | null;
  readonly reversedBy: { readonly id: string } | null;
}

export function LedgerLines({
  lines,
  testId = "ledger-line",
}: {
  lines: readonly LedgerLine[];
  /** Addresses each leg; the transfer page keeps the id its test already uses. */
  testId?: string;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const legs = lines.filter((line) => line.reversesId === null);

  return (
    <RecordList label={t("record.ledgerLines")}>
      {legs.map((leg) => (
        <RecordRow
          key={leg.id}
          testId={testId}
          // Neutral for both accounts: an account is not a state, and the one
          // colour the cash book keeps for money is the sign of the amount
          // beside it.
          title={<Badge tone="neutral">{enumLabel(t, "account", leg.account)}</Badge>}
          meta={
            <span className="tabular-nums">
              <Joined
                parts={[
                  format.dateTime(leg.date, "dayNumeric"),
                  leg.occurredOn
                    ? t("closing.occurredOn", {
                        date: format.dateTime(leg.occurredOn, "dayNumericNoYear"),
                      })
                    : null,
                ]}
              />
            </span>
          }
          amount={
            <Money
              amount={leg.amount}
              signed
              {...(leg.reversedBy ? { className: "text-ink-faint line-through" } : {})}
            />
          }
        />
      ))}
    </RecordList>
  );
}
