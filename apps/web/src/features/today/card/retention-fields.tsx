"use client";

import { useFormatter, useLocale, useTranslations } from "next-intl";
import { enumLabel } from "@mtm/platform/i18n";
import { AmountInput } from "@/components/domain/amount-input";
import { AccountSelect } from "@/components/domain/selects";
import { Button } from "@/components/ui/button";
import { LabelledField, Select } from "@/components/ui/field";
import { formatDay } from "@/lib/day";
import { translateMessage } from "@/lib/messages";
import type { EntrySlip } from "@/features/today/card/use-entry-form";

/**
 * The advance collected out of the money handed over, on the day's slip.
 *
 * A driver who owes an advance hands over the day's money and part of what
 * they owe; the manager types the whole of it above, and carves out here what
 * pays the advance back. Folded, the section says what is still owed; opened,
 * it proposes the excess over the target and reads the two figures back, so
 * what goes into the books is what the manager sees: so much in takings, so
 * much repaid, into which account. Draws what `useRetention` holds and nothing
 * of its own.
 */
export function RetentionFields({
  slip,
  money,
}: {
  slip: EntrySlip;
  /** An amount as text, as the card prints it. */
  money: (minorUnits: number) => string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const format = useFormatter();
  const { retention } = slip;
  if (retention.advances.length === 0 || retention.advance === null) return null;

  if (!retention.open) {
    return (
      <Button
        type="button"
        variant="ghost"
        icon="plus"
        data-testid="retention-open"
        className="self-start"
        onClick={() => retention.setOpen(true)}
      >
        {t("retention.open", { amount: money(retention.owed) })}
      </Button>
    );
  }

  return (
    <fieldset
      data-testid="retention"
      className="rounded-control bg-fill flex flex-col gap-3 p-3"
      aria-label={t("retention.amount")}
    >
      {retention.advances.length > 1 ? (
        <LabelledField
          label={t("retention.advance")}
          render={(control) => (
            <Select
              {...control}
              data-testid="retention-advance"
              value={retention.advance?.debtId ?? ""}
              onChange={(event) => retention.choose(event.target.value)}
            >
              {retention.advances.map((advance) => (
                <option key={advance.debtId} value={advance.debtId}>
                  {t(
                    advance.kind === "ARREARS"
                      ? "retention.arrearsOption"
                      : "retention.advanceOption",
                    {
                      day: formatDay(format, advance.openedOn),
                      amount: money(advance.outstanding),
                    },
                  )}
                </option>
              ))}
            </Select>
          )}
        />
      ) : null}

      <LabelledField
        label={t("retention.amount")}
        hint={t("retention.owed", { amount: money(retention.advance.outstanding) })}
        error={
          retention.refusal
            ? translateMessage(t, retention.refusal.key, retention.refusal.params, locale)
            : undefined
        }
        render={(control) => (
          <AmountInput
            {...control}
            data-testid="retention-amount"
            value={retention.text}
            onChange={(event) => retention.type(event.target.value)}
          />
        )}
      />

      <LabelledField
        label={t("debt.collectedInto")}
        render={(control) => (
          <AccountSelect
            {...control}
            data-testid="retention-account"
            value={retention.account}
            onChange={(event) => retention.setAccount(event.target.value)}
          />
        )}
      />

      {retention.split ? (
        <p className="text-ink-muted text-sm tabular-nums" data-testid="retention-read-back">
          {t("retention.readBack", {
            takings: money(retention.split.takings),
            retention: money(retention.split.retention),
            account: enumLabel(t, "account", retention.account),
          })}
        </p>
      ) : null}

      <Button
        type="button"
        variant="ghost"
        data-testid="retention-close"
        className="self-start"
        onClick={() => retention.setOpen(false)}
      >
        {t("retention.close")}
      </Button>
    </fieldset>
  );
}
