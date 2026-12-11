"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  PASSWORD_MIN_LENGTH,
  Role,
  TEMPORARY_PASSWORD_LIFETIME_HOURS,
  membersOf,
} from "@mtm/domain";
import { LOCALES, LOCALE_LABELS, toSupportedLocale } from "@mtm/platform/i18n";
import {
  grantFleetMembership,
  openAccount,
  restoreAccount,
  eraseManagedAccountPersonalData,
} from "@/app/actions/accounts";
import { DangerZone } from "@/components/ui/danger-zone";
import { useFleetTerms } from "@/lib/use-fleet-terms";
import { RecordForm } from "@/components/domain/record-form";
import { Checkbox, FormGrid, Input, LabelledField, Select } from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";
import { Notice } from "@/components/ui/page";
import { ReauthField } from "@/features/identity/reauth-field";
import { fieldMessage } from "@/lib/messages";
import { EnumSelect } from "@/components/domain/selects";

/**
 * Opening an account, and giving one back.
 *
 * There is no invitation by mail: an operation where not everyone has an email
 * address cannot depend on one arriving. The manager chooses a first password
 * and hands it over; it is temporary, and the first sign-in reaches the
 * change-password screen and nothing else.
 *
 * A page of its own, so the save is pinned above the phone's bar.
 */
export function NewAccountForm({ reauthConfirmed }: { reauthConfirmed: boolean }) {
  const t = useTranslations();
  // The fleet's default language, which a new account starts in unless told otherwise.
  const defaultLocale = toSupportedLocale(useFleetTerms().settings.defaultLocale);

  return (
    <RecordForm
      action={openAccount}
      submitLabel={t("settings.addAccount")}
      submitIcon="plus"
      actions="sticky"
      testId="new-account"
    >
      {(errors, params) => (
        <FormGrid>
          <Notice tone="info" className="sm:col-span-2">
            {t("settings.addAccountHelp", { hours: TEMPORARY_PASSWORD_LIFETIME_HOURS })}
          </Notice>

          <LabelledField
            label={t("driver.name")}
            error={fieldMessage(t, errors, "name")}
            render={(control) => (
              <Input {...control} name="name" required maxLength={200} data-testid="account-name" />
            )}
          />

          <LabelledField
            label={t("field.role")}
            render={(control) => (
              <EnumSelect
                {...control}
                namespace="role"
                values={membersOf(Role)}
                name="role"
                defaultValue={Role.PARTNER}
                data-testid="account-role"
              />
            )}
          />

          <LabelledField
            label={t("settings.username")}
            hint={t("settings.identifierHelp")}
            error={fieldMessage(t, errors, "username")}
            render={(control) => (
              <Input
                {...control}
                name="username"
                autoCapitalize="none"
                spellCheck={false}
                minLength={2}
                maxLength={40}
                data-testid="account-username"
              />
            )}
          />

          <LabelledField
            label={t("common.optional", { label: t("auth.email") })}
            error={fieldMessage(t, errors, "email")}
            render={(control) => <Input {...control} name="email" type="email" maxLength={200} />}
          />

          <LabelledField
            label={t("settings.initialPassword")}
            error={fieldMessage(t, errors, "password")}
            render={(control) => (
              <PasswordInput
                {...control}
                name="password"
                autoComplete="new-password"
                minLength={PASSWORD_MIN_LENGTH}
                required
                data-testid="account-password"
              />
            )}
          />

          <LabelledField
            label={t("field.locale")}
            render={(control) => (
              <Select {...control} name="locale" defaultValue={defaultLocale}>
                {LOCALES.map((locale) => (
                  <option key={locale} value={locale}>
                    {LOCALE_LABELS[locale]}
                  </option>
                ))}
              </Select>
            )}
          />

          <div className="sm:col-span-2">
            <ReauthField errors={errors} params={params} confirmed={reauthConfirmed} />
          </div>
        </FormGrid>
      )}
    </RecordForm>
  );
}

/**
 * A person who already signs in elsewhere, seated on this fleet.
 *
 * No password: theirs stays. They pick this fleet from Settings once they
 * are in.
 */
export function GrantMembershipForm({ reauthConfirmed }: { reauthConfirmed: boolean }) {
  const t = useTranslations();
  return (
    <RecordForm
      action={grantFleetMembership}
      submitLabel={t("settings.grantMembership")}
      submitIcon="plus"
      testId="grant-membership"
    >
      {(errors, params) => (
        <FormGrid>
          <Notice tone="info" className="sm:col-span-2">
            {t("settings.grantMembershipHelp")}
          </Notice>
          <LabelledField
            label={t("settings.grantIdentifier")}
            error={fieldMessage(t, errors, "identifier")}
            render={(control) => (
              <Input
                {...control}
                name="identifier"
                autoCapitalize="none"
                spellCheck={false}
                required
                maxLength={200}
                data-testid="grant-identifier"
              />
            )}
          />
          <LabelledField
            label={t("field.role")}
            render={(control) => (
              <EnumSelect
                {...control}
                namespace="role"
                values={membersOf(Role)}
                name="role"
                defaultValue={Role.PARTNER}
              />
            )}
          />
          <div className="sm:col-span-2">
            <ReauthField errors={errors} params={params} confirmed={reauthConfirmed} />
          </div>
        </FormGrid>
      )}
    </RecordForm>
  );
}

export function ReactivateAccountForm({ accountId }: { accountId: string }) {
  const t = useTranslations("settings");
  return (
    <RecordForm
      action={restoreAccount}
      submitLabel={t("reactivate")}
      variant="secondary"
      resetOnSuccess={false}
    >
      {() => <input type="hidden" name="id" value={accountId} />}
    </RecordForm>
  );
}

/**
 * Erasing an account's personal data.
 *
 * Irreversible, and it used to be one unconfirmed tap beside "Reactivate". Now
 * it is a danger zone, like withdrawing a driver's data, and asks for an
 * acknowledgement that has to be aimed at and for the password — each checked
 * by the server as well.
 */
export function EraseAccountForm({
  accountId,
  reauthConfirmed,
}: {
  accountId: string;
  reauthConfirmed: boolean;
}) {
  const t = useTranslations();
  const [understood, setUnderstood] = useState(false);

  return (
    <DangerZone
      summary={t("settings.erasePersonalData")}
      help={t("settings.erasePersonalDataHelp")}
      icon="trash"
      testId={`erase-account-${accountId}-zone`}
    >
      <RecordForm
        action={eraseManagedAccountPersonalData}
        submitLabel={t("settings.erasePersonalData")}
        submitIcon="trash"
        variant="danger"
        resetOnSuccess={false}
        submitDisabled={!understood}
        testId={`erase-account-${accountId}`}
      >
        {(errors, params) => (
          <>
            <input type="hidden" name="id" value={accountId} />
            <Checkbox
              name="acknowledged"
              checked={understood}
              onChange={(event) => setUnderstood(event.target.checked)}
              label={t("settings.eraseConfirm")}
              // A refusal, not a hint: the box is marked invalid and the
              // sentence announced, the way every other refused field is.
              error={fieldMessage(t, errors, "acknowledged")}
              data-testid="erase-confirm"
            />
            <ReauthField errors={errors} params={params} confirmed={reauthConfirmed} />
          </>
        )}
      </RecordForm>
    </DangerZone>
  );
}
