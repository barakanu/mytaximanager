"use client";

import { useTranslations } from "next-intl";
import type { BusinessDay } from "@mtm/domain";
import { declareStandDownEntry } from "@/app/actions/declarations";
import { ActionForm, PendingSubmit } from "@/components/ui/action-form";

/**
 * "Immobiliser (papiers)": a motorcycle riding on insurance that has run out
 * taken off the road for its papers, from `day`, in one tap. Nothing is blocked by an expired paper; this is the answer
 * offered where the alert is read. No task is opened with it: the worker's
 * renewal task already asks for the new paper.
 */
export function ImmobiliseForPapers({
  motorcycleId,
  day,
  testId,
}: {
  motorcycleId: string;
  day: BusinessDay;
  testId?: string;
}) {
  const t = useTranslations();
  return (
    <ActionForm action={declareStandDownEntry} testId={testId}>
      <input type="hidden" name="motorcycleId" value={motorcycleId} />
      <input type="hidden" name="startsOn" value={day} />
      <input type="hidden" name="reason" value="PAPERS" />
      <PendingSubmit variant="secondary" size="sm" icon="close">
        {t("paper.immobilise")}
      </PendingSubmit>
    </ActionForm>
  );
}
