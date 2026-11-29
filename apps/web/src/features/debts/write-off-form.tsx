"use client";

import { useTranslations } from "next-intl";
import { writeOffDebtEntry } from "@/app/actions/debts";
import { RecordForm } from "@/components/domain/record-form";
import { Input, LabelledField } from "@/components/ui/field";
import { Inset } from "@/components/ui/inset";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { Notice } from "@/components/ui/page";
import { ReauthField } from "@/features/identity/reauth-field";
import { fieldMessage } from "@/lib/messages";

/**
 * Writing off an advance the driver will not bring back.
 *
 * Folded away like a void, and styled as one: it takes a receivable out of
 * the capital. The explanation says what it does and what it does not — no
 * money moves, the cash left at the loan — and where the way back is: the
 * history, where reverting the write-off makes the advance owed again. The
 * reason is required, and kept on the advance and on the trail; the password
 * is asked again, as for every act that takes value out of the books.
 */
export function WriteOffForm({
  debtId,
  reauthConfirmed,
  arrears = false,
}: {
  debtId: string;
  reauthConfirmed: boolean;
  /** A shortfall: closing it changes no figure. An advance leaves the capital. */
  arrears?: boolean;
}) {
  const t = useTranslations();
  return (
    <LazyDisclosure
      testId="write-off-form"
      summary={t(arrears ? "debt.writeOffArrearsTitle" : "debt.writeOffTitle")}
      tone="danger"
      icon="archive"
    >
      <Inset>
        <RecordForm
          action={writeOffDebtEntry}
          submitLabel={t("debt.writeOff")}
          variant="danger"
          resetOnSuccess={false}
          successLabel={t("debt.writtenOffDone")}
        >
          {(errors, params) => (
            <div className="grid gap-3">
              <input type="hidden" name="id" value={debtId} />
              <Notice tone="info">
                {t(arrears ? "debt.writeOffArrearsHelp" : "debt.writeOffHelp")}
              </Notice>
              <LabelledField
                label={t("field.writeOffReason")}
                error={fieldMessage(t, errors, "reason")}
                render={(control) => (
                  <Input
                    {...control}
                    name="reason"
                    required
                    maxLength={200}
                    autoComplete="off"
                    data-testid="write-off-reason"
                  />
                )}
              />
              <ReauthField errors={errors} params={params} confirmed={reauthConfirmed} />
            </div>
          )}
        </RecordForm>
      </Inset>
    </LazyDisclosure>
  );
}
