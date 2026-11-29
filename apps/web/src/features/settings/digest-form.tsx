"use client";

import { useTranslations } from "next-intl";
import { updateWeeklyDigest } from "@/app/actions/account";
import { ActionForm, PendingSubmit } from "@/components/ui/action-form";
import { Checkbox } from "@/components/ui/field";

/**
 * Turning the weekly digest off, or back on.
 *
 * Submits on change for anyone with JavaScript and keeps a submit button for
 * anyone without, like the language: a preference that only an event handler
 * can change is one a phone without the bundle cannot change.
 */
export function DigestForm({ optedOut, hasEmail }: { optedOut: boolean; hasEmail: boolean }) {
  const t = useTranslations("settings");
  const common = useTranslations("common");

  // No address, no digest: a checkbox that turns on a mail nothing can carry
  // is a promise. The sentence says what to do instead, and the profile card
  // above is where the address goes.
  if (!hasEmail) {
    return (
      <p className="text-ink-faint text-sm" data-testid="digest-no-email">
        {t("weeklyDigestNoEmail")}
      </p>
    );
  }

  // What the digest is, and when it comes, is the card's own line above.
  return (
    <ActionForm action={updateWeeklyDigest} testId="digest-form">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Checkbox
          name="digestOptOut"
          defaultChecked={optedOut}
          label={t("digestOptOut")}
          onChange={(event) => event.currentTarget.form?.requestSubmit()}
          data-testid="digest-opt-out"
        />
        <PendingSubmit variant="secondary">{common("save")}</PendingSubmit>
      </div>
    </ActionForm>
  );
}
