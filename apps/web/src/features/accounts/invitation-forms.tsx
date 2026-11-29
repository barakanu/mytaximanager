"use client";

import { useActionState } from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { INVITATION_LIFETIME_DAYS, Role, membersOf } from "@mtm/domain";
import {
  createFleetInvitation,
  joinWithInvitation,
  joinWithNewAccount,
  revokeFleetInvitation,
} from "@/app/actions/invitations";
import { ActionForm, PendingSubmit } from "@/components/ui/action-form";
import { Button } from "@/components/ui/button";
import { CopyText } from "@/components/ui/copy-text";
import { whatsappShareHref } from "@/lib/whatsapp";
import { EnumSelect } from "@/components/domain/selects";
import { FormGrid, LabelledField } from "@/components/ui/field";
import { FormAlert } from "@/components/ui/form-alert";
import { Notice } from "@/components/ui/page";
import { RecordForm } from "@/components/domain/record-form";
import type { FormState } from "@/lib/form-action";
import { translateMessage } from "@/lib/messages";
import { AccountFields } from "@/features/auth/account-fields";

/**
 * A link that seats someone with a role: made here, handed over by message.
 * The link is shown once — it is not stored, only its digest is — with a way
 * to copy it and a way to send it straight into WhatsApp.
 */
export function InviteForm({ fleetName }: { fleetName: string }) {
  const t = useTranslations();
  const locale = useLocale();
  const format = useFormatter();
  const [state, dispatch, pending] = useActionState<FormState, FormData>(createFleetInvitation, {});
  const link = state.ok && typeof state.params?.link === "string" ? state.params.link : null;
  const expiresAt =
    state.ok && typeof state.params?.expiresAt === "string" ? state.params.expiresAt : null;
  return (
    <div className="flex flex-col gap-6">
      <form action={dispatch} className="flex flex-col gap-4" data-testid="invite">
        <LabelledField
          label={t("field.role")}
          hint={t("invitations.roleHint")}
          render={(control) => (
            <EnumSelect
              {...control}
              namespace="role"
              values={membersOf(Role)}
              name="role"
              defaultValue={Role.MANAGER}
              data-testid="invite-role"
            />
          )}
        />
        {state.errorKey ? (
          <FormAlert>{translateMessage(t, state.errorKey, state.params, locale)}</FormAlert>
        ) : null}
        <div>
          <Button type="submit" variant="primary" icon="plus" busy={pending}>
            {t("invitations.create")}
          </Button>
        </div>
      </form>

      {link ? (
        <Notice tone="positive" testId="invite-link">
          <span className="flex flex-col gap-3">
            <span>
              {t("invitations.linkReady", {
                days: INVITATION_LIFETIME_DAYS,
                date: expiresAt ? format.dateTime(new Date(expiresAt), "instantLong") : "",
              })}
            </span>
            <span className="bg-surface-1 rounded-control block px-3 py-2 font-mono text-xs break-all">
              {link}
            </span>
            <span className="flex flex-wrap gap-3">
              <CopyText
                text={link}
                label={t("invitations.copy")}
                copiedLabel={t("common.copied")}
                failedLabel={t("common.copyFailed")}
                selectAndCopyLabel={t("common.selectAndCopy")}
              />
              <a
                className="text-ink inline-flex min-h-11 items-center underline"
                href={whatsappShareHref(t("invitations.whatsappText", { fleet: fleetName, link }))}
                target="_blank"
                rel="noreferrer"
              >
                {t("invitations.shareWhatsapp")}
              </a>
            </span>
          </span>
        </Notice>
      ) : null}
    </div>
  );
}

/** Closes a link nobody used yet. */
export function RevokeInvitationForm({ id }: { id: string }) {
  const t = useTranslations("invitations");
  return (
    <ActionForm action={revokeFleetInvitation}>
      <input type="hidden" name="id" value={id} />
      <PendingSubmit variant="ghost" size="sm" icon="close">
        {t("revoke")}
      </PendingSubmit>
    </ActionForm>
  );
}

/** Joins with the account already signed in. */
export function JoinForm({ token, fleetName }: { token: string; fleetName: string }) {
  const t = useTranslations("invitations");
  return (
    <ActionForm action={joinWithInvitation} testId="join">
      <input type="hidden" name="token" value={token} />
      <PendingSubmit variant="primary" size="lg" block icon="check">
        {t("join", { fleet: fleetName })}
      </PendingSubmit>
    </ActionForm>
  );
}

/** Opens the invitee's own account: their name, identifier and password. */
export function JoinWithNewAccountForm({ token }: { token: string }) {
  const t = useTranslations();
  return (
    <RecordForm
      action={joinWithNewAccount}
      submitLabel={t("invitations.createAndJoin")}
      submitIcon="check"
      testId="join-new"
    >
      {(errors) => (
        <FormGrid className="sm:grid-cols-1">
          <input type="hidden" name="token" value={token} />
          <AccountFields errors={errors} emailRequired={false} />
        </FormGrid>
      )}
    </RecordForm>
  );
}
