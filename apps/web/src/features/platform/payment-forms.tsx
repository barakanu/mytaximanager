"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { BILLING_PERIODS, MAX_TRIAL_EXTENSION_DAYS } from "@mtm/domain";
import {
  confirmFleetPayment,
  extendFleetTrial,
  recordFleetPayment,
  rejectFleetPayment,
  reopenPlatformFleet,
  suspendPlatformFleet,
  voidFleetPayment,
} from "@/app/actions/platform";
import { RecordForm } from "@/components/domain/record-form";
import { Button } from "@/components/ui/button";
import { Input, LabelledField } from "@/components/ui/field";
import { fieldMessage } from "@/lib/messages";
import { type PaymentDefaults, PaymentFields } from "@/features/billing/payment-fields";

/**
 * The console's forms: a payment recorded or confirmed with the figures that
 * arrived, one rejected or voided with a note, a trial extended, writing
 * suspended or reopened. Every one names its fleet in a hidden field.
 */

/** Money seen arriving with no declaration: confirmed at once. */
export function RecordPaymentForm({
  fleetId,
  defaults,
  currencyCode,
}: {
  fleetId: string;
  defaults: PaymentDefaults;
  currencyCode: string;
}) {
  const t = useTranslations("admin");
  return (
    <RecordForm
      action={recordFleetPayment}
      submitLabel={t("recordPayment")}
      submitIcon="check"
      successLabel={t("paymentRecorded")}
      testId="record-payment"
    >
      {(errors) => (
        <>
          <input type="hidden" name="fleetId" value={fleetId} />
          <PaymentFields
            defaults={defaults}
            months={BILLING_PERIODS}
            currencyCode={currencyCode}
            errors={errors}
            withReference
            withPlan
            withNote
          />
        </>
      )}
    </RecordForm>
  );
}

/** A declared payment, confirmed with what actually arrived. */
export function ConfirmPaymentForm({
  fleetId,
  paymentId,
  defaults,
  currencyCode,
}: {
  fleetId: string;
  paymentId: string;
  defaults: PaymentDefaults;
  currencyCode: string;
}) {
  const t = useTranslations("admin");
  return (
    <RecordForm
      action={confirmFleetPayment}
      submitLabel={t("confirmPayment")}
      submitIcon="check"
      successLabel={t("paymentConfirmed")}
      testId={`confirm-payment-${paymentId}`}
    >
      {(errors) => (
        <>
          <input type="hidden" name="fleetId" value={fleetId} />
          <input type="hidden" name="paymentId" value={paymentId} />
          <PaymentFields
            defaults={defaults}
            months={BILLING_PERIODS}
            currencyCode={currencyCode}
            errors={errors}
            withReference={false}
            withPlan
            withNote
          />
        </>
      )}
    </RecordForm>
  );
}

/** A payment turned down, or a confirmed one voided: a note says why. */
export function RefusePaymentForm({
  fleetId,
  paymentId,
  kind,
}: {
  fleetId: string;
  paymentId: string;
  kind: "reject" | "void";
}) {
  const t = useTranslations();
  return (
    <RecordForm
      action={kind === "reject" ? rejectFleetPayment : voidFleetPayment}
      submitLabel={kind === "reject" ? t("admin.rejectPayment") : t("admin.voidPayment")}
      submitIcon="close"
      variant="danger"
      successLabel={kind === "reject" ? t("admin.paymentRejected") : t("admin.paymentVoided")}
      testId={`${kind}-payment-${paymentId}`}
    >
      {(errors) => (
        <>
          <input type="hidden" name="fleetId" value={fleetId} />
          <input type="hidden" name="paymentId" value={paymentId} />
          <LabelledField
            label={t("admin.refusalNote")}
            error={fieldMessage(t, errors, "note")}
            render={(control) => <Input {...control} name="note" required maxLength={500} />}
          />
        </>
      )}
    </RecordForm>
  );
}

/** More days on a trial. */
export function ExtendTrialForm({ fleetId }: { fleetId: string }) {
  const t = useTranslations();
  return (
    <RecordForm
      action={extendFleetTrial}
      submitLabel={t("admin.extendTrial")}
      submitIcon="plus"
      variant="secondary"
      successLabel={t("admin.trialExtended")}
      testId="extend-trial"
    >
      {(errors) => (
        <>
          <input type="hidden" name="fleetId" value={fleetId} />
          <LabelledField
            label={t("admin.extendDays")}
            error={fieldMessage(t, errors, "days", { max: MAX_TRIAL_EXTENSION_DAYS })}
            render={(control) => (
              <Input
                {...control}
                name="days"
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_TRIAL_EXTENSION_DAYS}
                defaultValue={14}
                required
              />
            )}
          />
        </>
      )}
    </RecordForm>
  );
}

/**
 * Writing closed, or reopened after a suspension.
 *
 * Closing writing of a whole fleet used to be one red tap. Reopening stays
 * one tap — restoring access is the safe direction. Suspending asks twice,
 * like withdrawing an account: the first tap turns into a confirmation with
 * what the act does written under it.
 */
export function SuspensionForm({ fleetId, suspended }: { fleetId: string; suspended: boolean }) {
  const t = useTranslations();
  const [confirming, setConfirming] = useState(false);

  if (suspended) {
    return (
      <RecordForm
        action={reopenPlatformFleet}
        submitLabel={t("admin.reopenFleet")}
        submitIcon="undo"
        variant="secondary"
        successLabel={t("admin.fleetReopened")}
        testId="reopen-fleet"
      >
        {() => <input type="hidden" name="fleetId" value={fleetId} />}
      </RecordForm>
    );
  }

  return (
    <div className="flex flex-col items-start gap-2" data-testid="suspend-fleet">
      {confirming ? (
        <>
          <p className="text-ink-muted max-w-prose text-sm">{t("admin.suspendFleetHelp")}</p>
          <RecordForm
            action={suspendPlatformFleet}
            submitLabel={t("admin.suspendFleetConfirm")}
            submitIcon="close"
            variant="danger"
            successLabel={t("admin.fleetSuspended")}
            testId="confirm-suspend-fleet"
            secondary={
              <Button variant="ghost" onClick={() => setConfirming(false)}>
                {t("common.cancel")}
              </Button>
            }
          >
            {() => <input type="hidden" name="fleetId" value={fleetId} />}
          </RecordForm>
        </>
      ) : (
        <Button
          variant="danger"
          icon="close"
          onClick={() => setConfirming(true)}
          data-testid="ask-suspend-fleet"
        >
          {t("admin.suspendFleet")}
        </Button>
      )}
    </div>
  );
}
