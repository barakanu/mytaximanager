"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { FormState } from "@/lib/form-action";
import { ChangeReasonField } from "@/components/domain/change-reason-field";
import { RecordForm } from "@/components/domain/record-form";
import { LiveFields } from "@/components/ui/live-fields";
import { Button } from "@/components/ui/button";
import { FormActions } from "@/components/ui/form-actions";
import { Inset } from "@/components/ui/inset";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { Notice } from "@/components/ui/page";
import { OnThisDevice } from "@/features/offline/on-this-device";
import { QueuedFormNotice } from "@/features/offline/queued-form-notice";
import { type Prepared, useQueuedSubmit } from "@/lib/offline/use-queued-submit";
import { useQueueOwner } from "@/lib/offline/use-queue-owner";

/**
 * Correcting a money record: the same edit on every kind.
 *
 * On screen it is an edit; under the hood it voids the live document and
 * writes a successor under the same lineage, with the comment every correction
 * carries. Two
 * shapes: the field records — takings, a cost, a debt, a repayment — go through
 * the on-device queue like the entries they correct, so a wrong figure noticed
 * in the yard is put right there (`QueuedCorrectionForm`); the desk records —
 * an apport, a sale, a payout — post a server action (`DeskCorrectionForm`).
 *
 * Seven forms of a hundred lines each used to carry their own disclosure, their
 * own change-reason field, their own date input and their own submit, and had
 * drifted: one date without a ceiling, one reason field that lost its comment.
 * A correction form is now this shell, the shared fields (`fields.tsx`) and the
 * payload it builds (`payloads.ts`) — nothing else.
 */

/** The disclosure every correction opens from, and the explanation inside it. */
function CorrectShell({ testId, children }: { testId: string; children: ReactNode }) {
  const t = useTranslations();
  return (
    // Drawn as a button, unlike the void beside it: on the record's page it is
    // the one correction a manager makes on purpose, and the void is the one
    // they are steered away from.
    <LazyDisclosure testId={testId} summary={t("correction.editTitle")} icon="edit">
      <Inset className="flex flex-col gap-3">
        <Notice tone="info">{t("correction.editExplain")}</Notice>
        {children}
      </Inset>
    </LazyDisclosure>
  );
}

/**
 * A correction that goes through the on-device queue.
 *
 * Owns what the four field corrections share: the queued submit, the form
 * element, the change reason, the notice and the submit row. A form gives it
 * its fields and `prepare` — its checks, then its payload; the reason is
 * checked here, first, because every correction asks for it.
 *
 * Once the entry is kept — on the server or on the device — the disclosure
 * closes: the fields still showing the old figure under a "saved" notice
 * invited a second correction of the same record. Kept on the device, a
 * notice says so and the row below lists the correction until it leaves;
 * accepted, nothing is drawn, because the page refreshes onto the successor.
 */
export function QueuedCorrectionForm({
  testId,
  id,
  prepare,
  children,
}: {
  testId: string;
  /** The live record being corrected; what a queued row is matched on. */
  id: string;
  /** The form's own checks, then its payload, given the trimmed change reason. */
  prepare: (changeReason: string) => Prepared;
  children: (fieldErrors: Readonly<Record<string, string>>) => ReactNode;
}) {
  const t = useTranslations();
  // Read here rather than threaded through every record page: the account the
  // queue works for is a fact of this tab, not of the record.
  const ownerId = useQueueOwner();
  const { busy, notice, send, clearNotice, fieldErrors, formRef, alertRef } = useQueuedSubmit({
    successKey: "correction.corrected",
  });
  const [changeReason, setChangeReason] = useState("");
  const [closed, setClosed] = useState<"queued" | "accepted" | null>(null);

  const save = async () => {
    clearNotice();
    const reason = changeReason.trim();
    // The reason first: every correction asks for it.
    const kept = await send(
      reason === "" ? { errors: { changeReason: "common.requiredField" } } : prepare(reason),
    );
    if (kept) setClosed(kept);
  };

  return (
    <>
      {closed === null ? (
        <CorrectShell testId={testId}>
          <form
            ref={formRef}
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <LiveFields className="flex flex-col gap-3">
              <ChangeReasonField
                name="changeReason"
                autoFocus
                value={changeReason}
                onChange={(event) => setChangeReason(event.target.value)}
                error={fieldErrors.changeReason}
              />
              {children(fieldErrors)}
              <QueuedFormNotice notice={notice} alertRef={alertRef} />
              <FormActions variant="inline">
                <Button type="submit" busy={busy} data-testid="correct-submit">
                  {t("correction.editSubmit")}
                </Button>
              </FormActions>
            </LiveFields>
          </form>
        </CorrectShell>
      ) : (
        <>
          {closed === "queued" ? (
            <Notice tone="info" testId="correction-pending">
              {t("correction.pendingOnDevice")}
            </Notice>
          ) : null}
          {/* Moved out of the form it left with: mounted afresh here, it
              announces the outcome the form did not live to announce. */}
          <QueuedFormNotice notice={notice} />
        </>
      )}
      {ownerId ? <OnThisDevice ownerId={ownerId} recordId={id} /> : null}
    </>
  );
}

/**
 * A correction posted from the desk, through a server action.
 *
 * The record and what it belongs to go as hidden fields, the change reason
 * first, then the form's own fields. The mutation id is `RecordForm`'s: a
 * retry after a lost answer is the same correction, never a second one.
 */
export function DeskCorrectionForm({
  testId,
  action,
  hidden,
  children,
}: {
  testId: string;
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  /** The record and its owner, sent as they are: `id`, `partnerId`, `motorcycleId`. */
  hidden: Readonly<Record<string, string>>;
  children: (errors: Readonly<Record<string, string>>) => ReactNode;
}) {
  const t = useTranslations();
  return (
    <CorrectShell testId={testId}>
      <RecordForm
        action={action}
        submitLabel={t("correction.editSubmit")}
        mintsMutationId
        resetOnSuccess={false}
        successLabel={t("correction.corrected")}
      >
        {(errors) => (
          <div className="flex flex-col gap-3">
            {Object.entries(hidden).map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))}
            <ChangeReasonField name="changeReason" autoFocus error={errors.changeReason} />
            {children(errors)}
          </div>
        )}
      </RecordForm>
    </CorrectShell>
  );
}
