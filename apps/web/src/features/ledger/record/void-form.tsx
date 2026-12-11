"use client";

import { useTranslations } from "next-intl";
import type { FormState } from "@/lib/form-action";
import { RecordForm } from "@/components/domain/record-form";
import { Input, LabelledField } from "@/components/ui/field";
import { Inset } from "@/components/ui/inset";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { Notice } from "@/components/ui/page";

/**
 * Cancelling a record or a period declared by mistake.
 *
 * One chrome for both: folded away, destructive, reason required. Ledger voids
 * reverse with a successor line; period voids (immobilisation, suspension)
 * erase the span so the calendar reads as if it had not been declared. The
 * copy keys differ; the control does not.
 *
 * The summary always says what it does — "Annuler cette écriture" — and the
 * submit confirms it. A bare "Annuler" is reserved for dismissing a form
 * (`common.cancel`); the hold-window control that drops a queued entry says
 * "Retirer" (`common.undo`). Nor is the glyph the undo arrow: a reversing
 * entry cannot itself be taken back.
 */

/** Period kinds: full catalogue paths so the message-key check can see them. */
const PERIOD_WORDS = {
  standDown: { title: "standDown.voidTitle", explain: "standDown.voidExplain" },
  suspension: { title: "suspension.voidTitle", explain: "suspension.voidExplain" },
} as const;

type PeriodKind = keyof typeof PERIOD_WORDS;

function VoidChrome({
  id,
  action,
  testId,
  title,
  explain,
}: {
  id: string;
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  testId: string;
  title: string;
  explain: string;
}) {
  const t = useTranslations("correction");

  return (
    <LazyDisclosure testId={testId} summary={title} tone="danger" icon="close">
      <Inset>
        <RecordForm
          action={action}
          submitLabel={t("voidSubmit")}
          submitIcon="close"
          variant="danger"
          resetOnSuccess={false}
          successLabel={t("voided")}
        >
          {(errors) => (
            <div className="grid gap-3">
              <input type="hidden" name="id" value={id} />
              <Notice tone="info">{explain}</Notice>
              <LabelledField
                label={t("voidReason")}
                error={errors.reason ? t("voidReasonRequired") : undefined}
                render={(control) => (
                  <Input
                    {...control}
                    name="reason"
                    required
                    maxLength={200}
                    autoComplete="off"
                    data-testid="void-reason"
                  />
                )}
              />
            </div>
          )}
        </RecordForm>
      </Inset>
    </LazyDisclosure>
  );
}

/** Void a ledger record: reverse and require a reason. */
export function VoidForm({
  id,
  action,
}: {
  id: string;
  action: (state: FormState, formData: FormData) => Promise<FormState>;
}) {
  const t = useTranslations("correction");
  return (
    <VoidChrome
      id={id}
      action={action}
      testId="void-form"
      title={t("voidTitle")}
      explain={t("voidExplain")}
    />
  );
}

/**
 * Void a period declared by mistake — an immobilisation or a suspension.
 * Nothing is reversed on the ledger; the span never happened.
 */
export function VoidPeriodForm({
  id,
  action,
  kind,
}: {
  id: string;
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  kind: PeriodKind;
}) {
  const t = useTranslations();
  const words = PERIOD_WORDS[kind];
  return (
    <VoidChrome
      id={id}
      action={action}
      testId={`void-${kind}`}
      title={t(words.title)}
      explain={t(words.explain)}
    />
  );
}
