import { movementOf } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { getLedgerGroup } from "@mtm/services";
import { RecordAmount } from "@/features/ledger/record/record-amount";
import { VoidForm } from "@/features/ledger/record/void-form";
import { voidLedgerGroupEntry } from "@/app/actions/ledger";
import { recordKind } from "../record-kind";

/**
 * A movement between the accounts — a transfer, or an adjustment of one — read
 * from the lines of its group. It has no row of its own: its history is kept
 * under the group, and it is voided but never corrected, so no successor.
 */
export const MOVEMENT = recordKind({
  titleKey: "cashbook.movement",
  entity: "LedgerGroup",
  load: getLedgerGroup,
  async view(lines, { id, manager, t }) {
    // The legs are the movement; the void's lines are its correction — when,
    // by whom and for what reason, which a movement with no parent row keeps
    // nowhere else (`movementOf`). A transfer's legs are ±X and an adjustment
    // has one: the size is the money that changed hands, whichever way it went.
    const { legs, reversal, amount } = movementOf(lines);
    const head = legs[0]!;
    const kind = head.kind === "ADJUSTMENT" ? "ADJUSTMENT" : "TRANSFER";
    const voided = reversal !== null;
    return {
      header: {
        kind,
        // The label typed for the movement is its title; the kind is the
        // eyebrow, so the two are never written out twice.
        title: head.note ?? enumLabel(t, "ledgerKind", kind),
        date: head.date,
        back: { href: "/cashbook", screen: t("nav.cashbook") },
      },
      voided: reversal
        ? { voidedAt: reversal.createdAt, voidedBy: reversal.createdBy, reason: reversal.note }
        : null,
      facts: {
        amount: (
          <RecordAmount
            label={t("field.amount")}
            amount={Math.abs(amount)}
            direction={amount < 0 ? "out" : "in"}
            voided={voided}
          />
        ),
        recordedBy: head.createdBy,
      },
      // A movement is corrected here rather than in the journal: a journal
      // line is one leg of two, and offering the control on a line meant a
      // rule about which leg was allowed to carry it.
      corrections: !voided && manager ? <VoidForm id={id} action={voidLedgerGroupEntry} /> : null,
      // A movement is nothing but its legs: they are open from the start.
      trail: { lines, linesTestId: "transfer-leg", linesOpen: true, canRevert: false },
    };
  },
});
