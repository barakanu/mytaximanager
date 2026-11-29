"use client";

import { useTranslations } from "next-intl";
import { anonymizeDriver } from "@/app/actions/drivers";
import { DangerZone } from "@/components/ui/danger-zone";
import { ReauthField } from "@/features/identity/reauth-field";
import { RecordForm } from "@/components/domain/record-form";
import { fieldMessage } from "@/lib/messages";
import { Checkbox } from "@/components/ui/field";

/**
 * Withdrawing a driver's personal data.
 *
 * Irreversible: the name, the telephone number and the attached documents go,
 * and the takings stay attributed to a record that no longer names anybody.
 * That made it the one action on this screen that could not be undone — and it
 * was rendered as a filled primary button, the most inviting control the
 * application has, sitting at the bottom of a card a thumb scrolls past.
 *
 * Now it is a danger zone: folded away, styled as destructive, and asking for
 * an explicit acknowledgement first. Not a confirmation dialogue: a dialogue is
 * dismissed by reflex, and a checkbox that has to be aimed at is a decision.
 * The submit stays live without it: the server refuses an unacknowledged
 * erasure, and its refusal is what the checkbox then says — a button that is
 * merely disabled explains nothing to the person tapping it.
 *
 * The action asks for the password again on top of that, like every other act
 * that cannot be undone, so the field it refuses on has to be rendered here:
 * without it the refusal has nowhere to appear and the manager meets a button
 * that does nothing. `reauthConfirmed` is the page saying a password typed
 * minutes ago still covers this session, and the page is made to say it — the
 * settings forms for the other irreversible acts are wired the same way.
 */
export function AnonymizeDriverForm({
  driverId,
  reauthConfirmed,
}: {
  driverId: string;
  reauthConfirmed: boolean;
}) {
  const t = useTranslations();

  return (
    <DangerZone
      summary={t("driver.anonymize")}
      help={t("driver.anonymizeHelp")}
      icon="trash"
      testId="anonymize-zone"
    >
      <RecordForm
        action={anonymizeDriver}
        submitLabel={t("driver.anonymize")}
        submitIcon="trash"
        variant="danger"
        resetOnSuccess={false}
      >
        {(errors, params) => (
          <>
            <input type="hidden" name="id" value={driverId} />
            <Checkbox
              name="acknowledged"
              label={t("driver.anonymizeConfirm")}
              error={fieldMessage(t, errors, "acknowledged")}
              data-testid="anonymize-confirm"
            />
            <ReauthField errors={errors} params={params} confirmed={reauthConfirmed} />
          </>
        )}
      </RecordForm>
    </DangerZone>
  );
}
