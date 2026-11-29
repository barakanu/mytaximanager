"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { type CurrencyTerms, MAX_MINOR_UNIT_EXPONENT, rateText } from "@mtm/domain";
import { saveOperatingStructure } from "@/app/actions/operation";
import { ChangeReasonField } from "@/components/domain/change-reason-field";
import { RecordForm } from "@/components/domain/record-form";
import { Notice } from "@/components/ui/page";
import { Checkbox, FormGrid, Input, LabelledField } from "@/components/ui/field";
import { ReauthField } from "@/features/identity/reauth-field";
import { fieldMessage } from "@/lib/messages";

/**
 * The fleet's time zone, its currency and its peg.
 *
 * The zone and the currency are locked once the books hold an amount — every
 * stored amount is a bare integer in the currency, and every stored day is
 * read in the zone — and the form says why rather than offering fields the
 * writer would refuse. Locked, they still travel with the form, in hidden
 * fields, so the peg changes without them. Every change asks for the
 * password again: each moves how every figure is read or entered.
 */
export function OperatingStructureForm({
  timeZone,
  currency,
  peg,
  structureFixed,
  reauthConfirmed,
  fromSetup = false,
}: {
  timeZone: string;
  currency: CurrencyTerms;
  peg: {
    readonly foreignCode: string;
    readonly foreignExponent: number;
    readonly scaledRate: number;
  } | null;
  /** Whether the books hold an amount, which fixes the zone and the currency. */
  structureFixed: boolean;
  reauthConfirmed: boolean;
  /** Opened from getting started: the save returns to the checklist. */
  fromSetup?: boolean;
}) {
  const t = useTranslations();
  const [pegged, setPegged] = useState(peg !== null);

  return (
    <RecordForm
      action={saveOperatingStructure}
      submitLabel={t("common.save")}
      resetOnSuccess={false}
      testId="operating-structure-form"
    >
      {(errors, params) => (
        <FormGrid>
          {fromSetup ? <input type="hidden" name="from" value="setup" /> : null}
          {structureFixed ? (
            <>
              <Notice tone="info" className="sm:col-span-2" testId="time-zone-fixed">
                {t("settings.timeZoneFixed")}
              </Notice>
              <input type="hidden" name="timeZone" value={timeZone} />
            </>
          ) : null}
          <LabelledField
            label={t("field.timeZone")}
            hint={structureFixed ? undefined : t("settings.timeZoneHint")}
            error={fieldMessage(t, errors, "timeZone")}
            className="sm:col-span-2"
            render={(control) => (
              <Input
                {...control}
                name={structureFixed ? undefined : "timeZone"}
                defaultValue={timeZone}
                disabled={structureFixed}
                required
                maxLength={64}
                autoComplete="off"
                spellCheck={false}
                data-testid="time-zone"
              />
            )}
          />

          {structureFixed ? (
            <>
              <Notice tone="info" className="sm:col-span-2" testId="currency-fixed">
                {t("settings.currencyFixed")}
              </Notice>
              <input type="hidden" name="currencyCode" value={currency.code} />
              <input type="hidden" name="minorUnitExponent" value={currency.minorUnitExponent} />
            </>
          ) : null}
          <LabelledField
            label={t("field.currencyCode")}
            hint={structureFixed ? undefined : t("settings.currencyCodeHint")}
            error={fieldMessage(t, errors, "currencyCode")}
            render={(control) => (
              <Input
                {...control}
                name={structureFixed ? undefined : "currencyCode"}
                defaultValue={currency.code}
                disabled={structureFixed}
                required
                minLength={3}
                maxLength={3}
                autoComplete="off"
                spellCheck={false}
                className="uppercase"
                data-testid="currency-code"
              />
            )}
          />
          <LabelledField
            label={t("field.minorUnitExponent")}
            hint={structureFixed ? undefined : t("settings.minorUnitExponentHint")}
            error={fieldMessage(t, errors, "minorUnitExponent")}
            render={(control) => (
              <Input
                {...control}
                name={structureFixed ? undefined : "minorUnitExponent"}
                type="number"
                min={0}
                max={MAX_MINOR_UNIT_EXPONENT}
                defaultValue={currency.minorUnitExponent}
                disabled={structureFixed}
                required
                data-testid="minor-unit-exponent"
              />
            )}
          />
          {structureFixed ? null : (
            <p className="text-ink-faint text-sm sm:col-span-2">
              {t("settings.currencyDefaultsNote")}
            </p>
          )}

          <Checkbox
            name="pegged"
            checked={pegged}
            onChange={(event) => setPegged(event.currentTarget.checked)}
            label={t("settings.pegged")}
            hint={t("settings.peggedHelp")}
            className="sm:col-span-2"
            data-testid="pegged"
          />
          {pegged ? (
            <>
              <LabelledField
                label={t("field.foreignCurrencyCode")}
                error={fieldMessage(t, errors, "foreignCurrencyCode")}
                render={(control) => (
                  <Input
                    {...control}
                    name="foreignCurrencyCode"
                    defaultValue={peg?.foreignCode ?? ""}
                    required
                    minLength={3}
                    maxLength={3}
                    autoComplete="off"
                    spellCheck={false}
                    className="uppercase"
                    data-testid="foreign-currency-code"
                  />
                )}
              />
              <LabelledField
                label={t("field.foreignMinorUnitExponent")}
                error={fieldMessage(t, errors, "foreignMinorUnitExponent")}
                render={(control) => (
                  <Input
                    {...control}
                    name="foreignMinorUnitExponent"
                    type="number"
                    min={0}
                    max={MAX_MINOR_UNIT_EXPONENT}
                    defaultValue={peg?.foreignExponent ?? 2}
                    required
                    data-testid="foreign-minor-unit-exponent"
                  />
                )}
              />
              <LabelledField
                label={t("field.pegRate")}
                hint={t("settings.pegRateHint")}
                error={fieldMessage(t, errors, "pegRate")}
                className="sm:col-span-2"
                render={(control) => (
                  <Input
                    {...control}
                    name="pegRate"
                    inputMode="decimal"
                    defaultValue={peg ? rateText(peg.scaledRate) : ""}
                    required
                    autoComplete="off"
                    data-testid="peg-rate"
                  />
                )}
              />
            </>
          ) : null}
          <ChangeReasonField error={errors.reason} />
          <div className="sm:col-span-2">
            <ReauthField errors={errors} params={params} confirmed={reauthConfirmed} />
          </div>
        </FormGrid>
      )}
    </RecordForm>
  );
}
