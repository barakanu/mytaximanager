"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  foreignToOperating,
  formatMoney,
  operatingToForeign,
  readMajorInput,
  toMajorString,
  type CurrencyTerms,
  type FixedRate,
} from "@mtm/domain";
import { AmountInput } from "@/components/domain/amount-input";
import { FormGrid, LabelledField } from "@/components/ui/field";

/**
 * A scratch pad that converts either way at the stored peg.
 *
 * Settings holds the rate; this screen is how a manager checks it before a
 * partner sends money, or settles an argument about what 200 € should have
 * landed as. Nothing typed here is recorded — the contribution form is what
 * writes the books.
 */
export function PegCheck({
  peg,
  operatingCurrency,
  foreignCurrency,
}: {
  peg: FixedRate;
  operatingCurrency: CurrencyTerms;
  foreignCurrency: CurrencyTerms;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const [foreignText, setForeignText] = useState("");
  const [operatingText, setOperatingText] = useState("");
  const [source, setSource] = useState<"foreign" | "operating" | null>(null);

  const onForeign = (raw: string) => {
    setForeignText(raw);
    setSource("foreign");
    const reading = readMajorInput(raw, foreignCurrency);
    if (!reading.ok || reading.minorUnits === 0) {
      setOperatingText("");
      return;
    }
    setOperatingText(toMajorString(foreignToOperating(reading.minorUnits, peg), operatingCurrency));
  };

  const onOperating = (raw: string) => {
    setOperatingText(raw);
    setSource("operating");
    const reading = readMajorInput(raw, operatingCurrency);
    if (!reading.ok || reading.minorUnits === 0) {
      setForeignText("");
      return;
    }
    setForeignText(toMajorString(operatingToForeign(reading.minorUnits, peg), foreignCurrency));
  };

  const foreignReading = readMajorInput(foreignText, foreignCurrency);
  const implied =
    source === "foreign" && foreignReading.ok && foreignReading.minorUnits > 0
      ? formatMoney(foreignToOperating(foreignReading.minorUnits, peg), operatingCurrency, locale)
      : null;

  return (
    <div className="flex flex-col gap-3" data-testid="peg-check">
      <FormGrid>
        <LabelledField
          label={t("settings.pegCheckForeign", { currency: foreignCurrency.code })}
          render={(control) => (
            <AmountInput
              {...control}
              name="pegCheckForeign"
              currency={foreignCurrency}
              value={foreignText}
              onChange={(event) => onForeign(event.target.value)}
              data-testid="peg-check-foreign"
            />
          )}
        />
        <LabelledField
          label={t("settings.pegCheckOperating", { currency: operatingCurrency.code })}
          render={(control) => (
            <AmountInput
              {...control}
              name="pegCheckOperating"
              currency={operatingCurrency}
              value={operatingText}
              onChange={(event) => onOperating(event.target.value)}
              data-testid="peg-check-operating"
            />
          )}
        />
      </FormGrid>
      {implied ? (
        <p className="text-ink-muted text-sm" data-testid="peg-check-result">
          {t("contribution.atPeg", { amount: implied })}
        </p>
      ) : null}
    </div>
  );
}
