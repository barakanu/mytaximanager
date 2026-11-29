"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import {
  ExpenseCategory,
  expenseCategoriesForEntry,
  type ExpenseCategory as Category,
} from "@mtm/domain";
import { AmountInput } from "@/components/domain/amount-input";
import { EnumSelect } from "@/components/domain/selects";
import { Button } from "@/components/ui/button";
import { Input, LabelledField } from "@/components/ui/field";

/**
 * A cost the driver paid before handing the rest over, on a day's slip and
 * on the correction of that day.
 *
 * Folded, one button. Opened, the amount, what kind of cost it was, and the
 * words that say which. A purchase of a motorcycle and an advance are not
 * offered: neither was paid at a pump out of the day's takings.
 */
export function TakingsCostFields({
  open,
  onOpen,
  onClose,
  amount,
  onAmount,
  category,
  onCategory,
  description,
  onDescription,
  error,
  readBack,
}: {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  amount: string;
  onAmount: (value: string) => void;
  category: Category;
  onCategory: (value: Category) => void;
  description: string;
  onDescription: (value: string) => void;
  error?: string | undefined;
  /** What the day counts as, once the cost is an amount. */
  readBack?: ReactNode | undefined;
}) {
  const t = useTranslations();
  const categories = expenseCategoriesForEntry().filter(
    (offered) => offered !== ExpenseCategory.ACQUISITION,
  );

  if (!open) {
    return (
      <Button
        type="button"
        variant="ghost"
        icon="plus"
        data-testid="takings-cost-open"
        className="self-start"
        onClick={onOpen}
      >
        {t("takingsCost.open")}
      </Button>
    );
  }

  return (
    <fieldset
      data-testid="takings-cost"
      className="rounded-control bg-fill flex flex-col gap-3 p-3"
      aria-label={t("takingsCost.amount")}
    >
      <LabelledField
        label={t("takingsCost.amount")}
        error={error}
        render={(control) => (
          <AmountInput
            {...control}
            data-testid="takings-cost-amount"
            value={amount}
            onChange={(event) => onAmount(event.target.value)}
          />
        )}
      />
      <LabelledField
        label={t("field.category")}
        render={(control) => (
          <EnumSelect
            {...control}
            namespace="expenseCategory"
            values={categories}
            data-testid="takings-cost-category"
            value={category}
            onChange={(event) => onCategory(event.target.value as Category)}
          />
        )}
      />
      <LabelledField
        label={t("takingsCost.description")}
        render={(control) => (
          <Input
            {...control}
            data-testid="takings-cost-description"
            value={description}
            maxLength={200}
            onChange={(event) => onDescription(event.target.value)}
          />
        )}
      />
      {readBack ? (
        <p className="text-ink-muted text-sm tabular-nums" data-testid="takings-cost-read-back">
          {readBack}
        </p>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        data-testid="takings-cost-close"
        className="self-start"
        onClick={onClose}
      >
        {t("takingsCost.close")}
      </Button>
    </fieldset>
  );
}
