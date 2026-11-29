"use client";

import { useLocale, useTranslations } from "next-intl";
import {
  DRIVER_PAPER_KINDS,
  FLEET_SETTING_BOUNDS,
  type FleetSettings,
  PAPER_KINDS,
  timeOfDayText,
} from "@mtm/domain";
import { LOCALES, LOCALE_LABELS, enumLabel } from "@mtm/platform/i18n";
import {
  saveAlertWindows,
  saveLanguageAndMail,
  saveReminderTimes,
  saveReportThresholds,
} from "@/app/actions/operation";
import { ChangeReasonField } from "@/components/domain/change-reason-field";
import { RecordForm } from "@/components/domain/record-form";
import { Checkbox, FormGrid, Input, LabelledField, Select } from "@/components/ui/field";
import { fieldMessage } from "@/lib/messages";

/**
 * What a manager tunes, one form per subject.
 *
 * Each form sends its own figures and a reason, and leaves the others as they
 * are; the writer judges the whole row, so a band out of order or a sender
 * name that would break a header is refused on its field. Every bound a field
 * shows is the one the database's CHECK holds (`FLEET_SETTING_BOUNDS`).
 */

type Errors = Record<string, string>;

/** The settings typed as a whole number. */
type BoundedName =
  | "paperWarningDays"
  | "taskSoonDays"
  | "debtSoonDays"
  | "catchUpDays"
  | "repairBillDays"
  | "targetMetRate"
  | "completenessGoodFrom"
  | "completenessFairFrom"
  | "completenessPoorFrom"
  | "paybackHorizonWeeks"
  | "confirmTakingsFromRate";

/** A whole number between two bounds, with the bounds said under it. */
function BoundedField({
  name,
  value,
  bounds,
  unit,
  errors,
  hint,
}: {
  name: BoundedName;
  value: number;
  bounds: { readonly min: number; readonly max: number };
  unit: "days" | "percent" | "weeks";
  errors: Errors;
  /** What the figure does, before its bounds. */
  hint?: string;
}) {
  const t = useTranslations();
  const range = t(
    unit === "days"
      ? "settings.daysRange"
      : unit === "percent"
        ? "settings.percentRange"
        : "settings.weeksRange",
    bounds,
  );
  return (
    <LabelledField
      label={t(`field.${name}`)}
      hint={hint ? `${hint} ${range}` : range}
      error={fieldMessage(t, errors, name)}
      render={(control) => (
        <Input
          {...control}
          name={name}
          type="number"
          inputMode="numeric"
          min={bounds.min}
          max={bounds.max}
          step={1}
          defaultValue={value}
          required
          data-testid={`setting-${name}`}
        />
      )}
    />
  );
}

/** A time of day a reminder goes out at. */
function TimeField({
  name,
  value,
  errors,
}: {
  name: "missingRevenueRemindAt" | "overdueDebtsRemindAt" | "fleetAttentionRemindAt";
  value: number;
  errors: Errors;
}) {
  const t = useTranslations();
  const locale = useLocale();
  return (
    <LabelledField
      label={t(`field.${name}`)}
      error={fieldMessage(t, errors, name)}
      render={(control) => (
        <Input
          {...control}
          name={name}
          type="time"
          // The UI's language, as the date fields do: 19:00, not 07:00 PM.
          lang={locale}
          step={60}
          defaultValue={timeOfDayText(value)}
          required
          data-testid={`setting-${name}`}
        />
      )}
    />
  );
}

/**
 * The three reminder hours as chosen — the ones that apply from tomorrow when
 * a change is pending. The page says from when.
 */
export function ReminderTimesForm({ settings }: { settings: FleetSettings }) {
  const t = useTranslations();
  return (
    <RecordForm
      action={saveReminderTimes}
      submitLabel={t("common.save")}
      resetOnSuccess={false}
      testId="reminder-times-form"
    >
      {(errors) => (
        <FormGrid>
          <TimeField
            name="missingRevenueRemindAt"
            value={settings.missingRevenueRemindAt}
            errors={errors}
          />
          <TimeField
            name="overdueDebtsRemindAt"
            value={settings.overdueDebtsRemindAt}
            errors={errors}
          />
          <TimeField
            name="fleetAttentionRemindAt"
            value={settings.fleetAttentionRemindAt}
            errors={errors}
          />
          <ChangeReasonField error={errors.reason} />
        </FormGrid>
      )}
    </RecordForm>
  );
}

/**
 * How far ahead papers, tasks and debts are flagged; how far back a day and an
 * ended immobilisation are still offered; what every motorcycle carries.
 */
export function AlertWindowsForm({ settings }: { settings: FleetSettings }) {
  const t = useTranslations();
  return (
    <RecordForm
      action={saveAlertWindows}
      submitLabel={t("common.save")}
      resetOnSuccess={false}
      testId="alert-windows-form"
    >
      {(errors) => (
        <FormGrid>
          <BoundedField
            name="paperWarningDays"
            value={settings.paperWarningDays}
            bounds={FLEET_SETTING_BOUNDS.paperWarningDays}
            unit="days"
            errors={errors}
          />
          <BoundedField
            name="taskSoonDays"
            value={settings.taskSoonDays}
            bounds={FLEET_SETTING_BOUNDS.taskSoonDays}
            unit="days"
            errors={errors}
          />
          <BoundedField
            name="debtSoonDays"
            value={settings.debtSoonDays}
            bounds={FLEET_SETTING_BOUNDS.debtSoonDays}
            unit="days"
            errors={errors}
          />
          <BoundedField
            name="catchUpDays"
            value={settings.catchUpDays}
            bounds={FLEET_SETTING_BOUNDS.catchUpDays}
            unit="days"
            errors={errors}
          />
          <BoundedField
            name="repairBillDays"
            value={settings.repairBillDays}
            bounds={FLEET_SETTING_BOUNDS.repairBillDays}
            unit="days"
            errors={errors}
          />
          <fieldset className="flex flex-col gap-1 sm:col-span-2" data-testid="expected-papers">
            <legend className="text-ink text-sm font-medium">{t("settings.expectedPapers")}</legend>
            <p className="text-ink-faint text-sm">{t("settings.expectedPapersHelp")}</p>
            <div className="grid gap-x-4 sm:grid-cols-2">
              {PAPER_KINDS.map((kind) => (
                <Checkbox
                  key={kind}
                  name="expectedPaperKinds"
                  value={kind}
                  defaultChecked={settings.expectedPaperKinds.includes(kind)}
                  label={enumLabel(t, "paperKind", kind)}
                  data-testid={`expected-paper-${kind}`}
                />
              ))}
            </div>
            {errors.expectedPaperKinds ? (
              <p role="alert" className="text-critical text-sm">
                {fieldMessage(t, errors, "expectedPaperKinds")}
              </p>
            ) : null}
          </fieldset>
          <fieldset
            className="flex flex-col gap-1 sm:col-span-2"
            data-testid="expected-driver-papers"
          >
            <legend className="text-ink text-sm font-medium">
              {t("settings.expectedDriverPapers")}
            </legend>
            <p className="text-ink-faint text-sm">{t("settings.expectedDriverPapersHelp")}</p>
            <div className="grid gap-x-4 sm:grid-cols-2">
              {DRIVER_PAPER_KINDS.map((kind) => (
                <Checkbox
                  key={kind}
                  name="expectedDriverPaperKinds"
                  value={kind}
                  defaultChecked={settings.expectedDriverPaperKinds.includes(kind)}
                  label={enumLabel(t, "driverPaperKind", kind)}
                  data-testid={`expected-driver-paper-${kind}`}
                />
              ))}
            </div>
            {errors.expectedDriverPaperKinds ? (
              <p role="alert" className="text-critical text-sm">
                {fieldMessage(t, errors, "expectedDriverPaperKinds")}
              </p>
            ) : null}
          </fieldset>
          <ChangeReasonField error={errors.reason} />
        </FormGrid>
      )}
    </RecordForm>
  );
}

/** Where a report's figures change colour, and when takings ask for a second look. */
export function ReportThresholdsForm({ settings }: { settings: FleetSettings }) {
  const t = useTranslations();
  return (
    <RecordForm
      action={saveReportThresholds}
      submitLabel={t("common.save")}
      resetOnSuccess={false}
      testId="report-thresholds-form"
    >
      {(errors) => (
        <FormGrid>
          <BoundedField
            name="targetMetRate"
            value={settings.targetMetRate}
            bounds={FLEET_SETTING_BOUNDS.targetMetRate}
            unit="percent"
            errors={errors}
          />
          <BoundedField
            name="paybackHorizonWeeks"
            value={settings.paybackHorizonWeeks}
            bounds={FLEET_SETTING_BOUNDS.paybackHorizonWeeks}
            unit="weeks"
            errors={errors}
          />
          <BoundedField
            name="completenessGoodFrom"
            value={settings.completenessGoodFrom}
            bounds={FLEET_SETTING_BOUNDS.completeness}
            unit="percent"
            errors={errors}
          />
          <BoundedField
            name="completenessFairFrom"
            value={settings.completenessFairFrom}
            bounds={FLEET_SETTING_BOUNDS.completeness}
            unit="percent"
            errors={errors}
          />
          <BoundedField
            name="completenessPoorFrom"
            value={settings.completenessPoorFrom}
            bounds={FLEET_SETTING_BOUNDS.completeness}
            unit="percent"
            errors={errors}
          />
          <BoundedField
            name="confirmTakingsFromRate"
            value={settings.confirmTakingsFromRate}
            bounds={FLEET_SETTING_BOUNDS.confirmTakingsFromRate}
            unit="percent"
            errors={errors}
            hint={t("settings.confirmTakingsHint")}
          />
          <ChangeReasonField error={errors.reason} />
        </FormGrid>
      )}
    </RecordForm>
  );
}

/** The language a screen speaks to nobody signed in, and the name mail goes out under. */
export function LanguageAndMailForm({ settings }: { settings: FleetSettings }) {
  const t = useTranslations();
  return (
    <RecordForm
      action={saveLanguageAndMail}
      submitLabel={t("common.save")}
      resetOnSuccess={false}
      testId="language-and-mail-form"
    >
      {(errors) => (
        <FormGrid>
          <LabelledField
            label={t("field.defaultLocale")}
            hint={t("field.defaultLocaleHint")}
            error={fieldMessage(t, errors, "defaultLocale")}
            render={(control) => (
              <Select
                {...control}
                name="defaultLocale"
                defaultValue={settings.defaultLocale}
                data-testid="setting-defaultLocale"
              >
                {LOCALES.map((locale) => (
                  <option key={locale} value={locale}>
                    {LOCALE_LABELS[locale]}
                  </option>
                ))}
              </Select>
            )}
          />
          <LabelledField
            label={t("field.mailSenderName")}
            error={fieldMessage(t, errors, "mailSenderName")}
            render={(control) => (
              <Input
                {...control}
                name="mailSenderName"
                defaultValue={settings.mailSenderName}
                required
                maxLength={FLEET_SETTING_BOUNDS.mailSenderName.max}
                autoComplete="off"
                data-testid="setting-mailSenderName"
              />
            )}
          />
          <ChangeReasonField error={errors.reason} />
        </FormGrid>
      )}
    </RecordForm>
  );
}
