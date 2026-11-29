"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { deactivateManagedAccount } from "@/app/actions/accounts";
import { RecordForm } from "@/components/domain/record-form";
import { Button } from "@/components/ui/button";
import { ReauthField } from "@/features/identity/reauth-field";

/**
 * Closing somebody's access.
 *
 * Two taps, not one: the first turns the button into a confirmation, with a
 * way back beside it and what the act does written under it. Deactivating
 * ends every session that account holds, and a red button on a phone is
 * exactly where a thumb lands while scrolling past. Undoing is one more tap
 * ("Reactivate"), but the sessions it closed do not come back. The password
 * (or a recent step-up) is asked again: an unlocked phone must not withdraw
 * a co-manager.
 */
export function DeactivateAccountForm({
  accountId,
  reauthConfirmed,
}: {
  accountId: string;
  reauthConfirmed: boolean;
}) {
  const t = useTranslations();
  const [confirming, setConfirming] = useState(false);

  return (
    <div className="flex flex-col items-start gap-2" data-testid={`deactivate-${accountId}`}>
      {confirming ? (
        <>
          <p className="text-ink-muted max-w-prose text-sm">{t("settings.deactivateHelp")}</p>
          <RecordForm
            action={deactivateManagedAccount}
            submitLabel={t("common.confirm")}
            variant="danger"
            resetOnSuccess={false}
            secondary={
              <Button variant="ghost" onClick={() => setConfirming(false)}>
                {t("common.cancel")}
              </Button>
            }
          >
            {(errors, params) => (
              <>
                <input type="hidden" name="id" value={accountId} />
                <ReauthField errors={errors} params={params} confirmed={reauthConfirmed} />
              </>
            )}
          </RecordForm>
        </>
      ) : (
        <Button variant="danger" onClick={() => setConfirming(true)} data-testid="ask-deactivate">
          {t("settings.deactivate")}
        </Button>
      )}
    </div>
  );
}
