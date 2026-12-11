import { dateToBusinessDay } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { bookBalanceThrough, currentBusinessDay, getCashCount, ledgerLinesOf } from "@mtm/services";
import { Money } from "@/components/domain/money";
import { Fact } from "@/components/ui/stat";
import { cashCountHref, dayHref } from "@/lib/routes";
import { RecordAmount } from "@/features/ledger/record/record-amount";
import { VoidForm } from "@/features/ledger/record/void-form";
import { CorrectCashCountForm } from "@/features/cashbook/correct-cash-count-form";
import { voidCashCountEntry } from "@/app/actions/cash-counts";
import { recordKind } from "../record-kind";

/**
 * A count of one account: what was in the drawer, what the books said, and
 * the gap the count posted.
 *
 * A live count left the books of its day at what was counted. A movement
 * entered late about that day moves them, and the page then says so instead
 * of going on saying the drawer matches: the books are read again here.
 */
export const CASH_COUNT = recordKind({
  titleKey: "cashbook.countOne",
  entity: "CashCount",
  load: getCashCount,
  document: { href: cashCountHref, lineage: (count) => count },
  async view(count, { manager, t }) {
    const voided = count.voidedAt !== null;
    const day = dateToBusinessDay(count.date);
    const [today, lines, booksNow] = await Promise.all([
      currentBusinessDay(),
      ledgerLinesOf({ cashCountId: count.id }),
      voided ? null : bookBalanceThrough(count.account, day),
    ]);
    const moved = booksNow !== null && booksNow !== count.countedAmount;
    return {
      header: {
        kind: { label: t("cashbook.countOne") },
        title: enumLabel(t, "account", count.account),
        date: count.date,
        back: { href: dayHref(day), screen: t("nav.today") },
      },
      voided: count.voidedAt
        ? { voidedAt: count.voidedAt, voidedBy: count.voidedBy, reason: count.voidReason }
        : null,
      facts: {
        amount: (
          <RecordAmount
            label={t("cashbook.countCounted")}
            amount={count.countedAmount}
            voided={voided}
          />
        ),
        recordedBy: count.createdBy,
        children: (
          <>
            <Fact
              label={t("cashbook.countBooks")}
              value={<Money amount={count.bookBalance} />}
              tone="muted"
            />
            <Fact
              label={t("cashbook.countGap")}
              value={<Money amount={count.variance} signed={count.variance !== 0} />}
              tone="muted"
            />
            {moved ? (
              <Fact
                label={t("cashbook.countBooksNow")}
                value={<Money amount={booksNow} />}
                tone="muted"
              />
            ) : null}
            {count.note ? (
              <Fact
                label={t("cashbook.countReason")}
                value={count.note}
                tone="muted"
                className="sm:col-span-2"
              />
            ) : null}
          </>
        ),
        aside: moved ? (
          <p className="text-ink-muted text-sm" data-testid="count-books-moved">
            {t("cashbook.countBooksMoved")}
          </p>
        ) : count.variance === 0 ? (
          <p className="text-ink-muted text-sm">{t("cashbook.countMatches")}</p>
        ) : null,
      },
      corrections:
        !voided && manager ? (
          <>
            <CorrectCashCountForm
              id={count.id}
              day={day}
              account={count.account}
              counted={count.countedAmount}
              note={count.note}
              today={today}
            />
            <VoidForm id={count.id} action={voidCashCountEntry} />
          </>
        ) : null,
      trail: { lines, canRevert: manager },
    };
  },
});
