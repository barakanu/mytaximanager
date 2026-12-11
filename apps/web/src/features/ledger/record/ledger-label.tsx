import { useTranslations } from "next-intl";
import { DebtType, type DebtParty } from "@mtm/domain";
import { accountName, debtPartyLabel } from "@/lib/names";
import { enumLabel } from "@mtm/platform/i18n";

/**
 * The wording shown for one ledger movement.
 *
 * Composed here rather than stored: the entry keeps a link to whatever caused
 * it, and the sentence is assembled in the reader's language at display time.
 * A reversal reuses its source's wording, prefixed, so the journal reads as
 * "cancellation of X" rather than as an unexplained opposite amount.
 *
 * Every kind is named the same way — the kind, then its subject — because a
 * journal where takings read "Recette — Moto 3" and an expense read "Pneus"
 * made the reader work out from the amount's sign which lines were costs.
 *
 * Rendered on the server: the journal is read, not interacted with, and a
 * hundred labels shipped as client components would be a hundred hydrations
 * for text that never changes.
 */

export interface LedgerLabelSource {
  readonly kind: string;
  readonly note: string | null;
  readonly reversesId: string | null;
  /** The line a reversal cancels: its wording is the reversal's subject. */
  readonly reverses?: { readonly kind: string; readonly note: string | null } | null;
  readonly revenue: { motorcycle: { number: number } } | null;
  readonly expense: { description: string } | null;
  readonly contribution: { partner: { name: string } } | null;
  readonly repayment: { debt: DebtParty } | null;
  readonly debt: (DebtParty & { readonly type?: string }) | null;
  readonly sale?: { motorcycle: { number: number } } | null;
  readonly payout?: { partner: { name: string } } | null;
  readonly cashCount?: { readonly id: string; readonly note: string | null } | null;
}

type LedgerKindKey =
  | "REVENUE"
  | "EXPENSE"
  | "CONTRIBUTION"
  | "REPAYMENT"
  | "LOAN"
  | "SALE"
  | "PAYOUT"
  | "TRANSFER"
  | "ADJUSTMENT";

export function LedgerLabel({ entry }: { entry: LedgerLabelSource }) {
  const t = useTranslations();
  const party = (debt: DebtParty) => debtPartyLabel(debt, t);

  // A reversal carries the reason it was made in its own note; what it cancels
  // is named from the line it reverses, whose note is a transfer's label.
  const subject = entry.reversesId ? (entry.reverses ?? null) : entry;

  const of = (kind: LedgerKindKey, subject: string) =>
    t("cashbook.movementOf", {
      kind: enumLabel(t, "ledgerKind", kind),
      subject,
    });

  const base = (() => {
    if (entry.revenue) {
      return of("REVENUE", t("motorcycle.label", { number: entry.revenue.motorcycle.number }));
    }
    if (entry.expense) return of("EXPENSE", entry.expense.description);
    if (entry.contribution) {
      return of("CONTRIBUTION", accountName(entry.contribution.partner.name, t));
    }
    if (entry.repayment) return of("REPAYMENT", party(entry.repayment.debt));
    if (entry.debt) {
      const kindLabel =
        entry.debt.type === DebtType.CASH_LOAN
          ? enumLabel(t, "debtType", DebtType.CASH_LOAN)
          : enumLabel(t, "ledgerKind", "LOAN");
      return t("cashbook.movementOf", { kind: kindLabel, subject: party(entry.debt) });
    }
    if (entry.sale) {
      return of("SALE", t("motorcycle.label", { number: entry.sale.motorcycle.number }));
    }
    if (entry.payout) return of("PAYOUT", accountName(entry.payout.partner.name, t));
    if (entry.cashCount) {
      const reason = subject?.note;
      return reason ? t("cashbook.countMovement", { subject: reason }) : t("cashbook.countOne");
    }
    // A transfer or an adjustment: the one movement whose wording is stored,
    // because no record supplies it. Its kind first, like every other line.
    const kind = (subject?.kind ?? entry.kind) as LedgerKindKey;
    const note = subject?.note;
    return note ? of(kind, note) : enumLabel(t, "ledgerKind", kind);
  })();

  if (!entry.reversesId) return <>{base}</>;

  // What was cancelled on one line, why on the next. Joined with a dash, the
  // reason read as part of the label — "Annulation de : Transfert — Pneus —
  // wrong amount" is a sentence nobody can parse at a glance.
  return (
    <span className="flex flex-col gap-1">
      <span>{t("cashbook.reversalOf", { label: base })}</span>
      {entry.note ? (
        <span className="text-ink-faint text-xs">
          {t("correction.voidedBecause", { reason: entry.note })}
        </span>
      ) : null}
    </span>
  );
}
