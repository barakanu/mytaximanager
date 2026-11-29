"use client";

import { useTranslations } from "next-intl";
import { revertChangeEntry } from "@/app/actions/ledger";
import { RecordForm } from "@/components/domain/record-form";
import { Input, LabelledField } from "@/components/ui/field";
import { Inset } from "@/components/ui/inset";
import { LazyDisclosure } from "@/components/ui/lazy-disclosure";
import { Notice } from "@/components/ui/page";
import { ReauthField } from "@/features/identity/reauth-field";

/**
 * Putting one change back, with the reason for doing so.
 *
 * The one part of the history panel that holds state — the form and its
 * answer — so the one part that is a client component; the trail around it is
 * drawn on the server. Putting back the operating terms or an advance's
 * write-off asks for the password, as making them did (`asksForPassword`).
 */
export function RevertForm({
  eventId,
  asksForPassword,
  reauthConfirmed,
}: {
  eventId: string;
  asksForPassword: boolean;
  reauthConfirmed: boolean;
}) {
  const t = useTranslations("history");
  return (
    <LazyDisclosure testId={`revert-${eventId}`} summary={t("revert")} tone="quiet" icon="undo">
      <Inset>
        <RecordForm
          action={revertChangeEntry}
          submitLabel={t("revertConfirm")}
          submitIcon="undo"
          resetOnSuccess={false}
          successLabel={t("reverted")}
        >
          {(errors, params) => (
            <div className="grid gap-3">
              <input type="hidden" name="auditEventId" value={eventId} />
              <Notice tone="info">{t("revertExplain")}</Notice>
              <LabelledField
                label={t("revertReason")}
                error={errors.reason ? t("revertReasonRequired") : undefined}
                render={(control) => (
                  <Input
                    {...control}
                    name="reason"
                    required
                    maxLength={200}
                    autoComplete="off"
                    data-testid="revert-reason"
                  />
                )}
              />
              {asksForPassword ? (
                <ReauthField errors={errors} params={params} confirmed={reauthConfirmed} />
              ) : null}
            </div>
          )}
        </RecordForm>
      </Inset>
    </LazyDisclosure>
  );
}
