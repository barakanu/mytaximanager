"use client";

import { useTranslations } from "next-intl";
import { Role, membersOf } from "@mtm/domain";
import { updateManagedProfile } from "@/app/actions/accounts";
import { updateOwnProfile, updateOwnRole } from "@/app/actions/account";
import { RecordForm } from "@/components/domain/record-form";
import { ChangeReasonField } from "@/components/domain/change-reason-field";
import { FormGrid, Input, LabelledField } from "@/components/ui/field";
import { ReauthField } from "@/features/identity/reauth-field";
import { fieldMessage } from "@/lib/messages";
import { EnumSelect } from "@/components/domain/selects";

/**
 * One's own name and sign-in identifier.
 *
 * The role is a different form: this one is what a partner may change. A new
 * handle or address asks for the password again; the field is not standing at
 * rest (a name alone needs none), and comes up with the server's answer when
 * the edit needs it.
 */
export function OwnProfileForm({
  name,
  username,
  email,
}: {
  name: string;
  username: string | null;
  email: string | null;
}) {
  const t = useTranslations();

  return (
    <RecordForm
      action={updateOwnProfile}
      submitLabel={t("common.save")}
      resetOnSuccess={false}
      testId="own-profile"
    >
      {(errors, params) => (
        <FormGrid>
          <ProfileFields name={name} username={username} email={email} errors={errors} />
          <ChangeReasonField error={errors.reason} />
          {errors.currentPassword ? (
            <div className="sm:col-span-2">
              <ReauthField errors={errors} params={params} confirmed={false} />
            </div>
          ) : null}
        </FormGrid>
      )}
    </RecordForm>
  );
}

/**
 * One's own role.
 *
 * Only a fleet manager reaches this form. Stepping down while nobody else can
 * run the fleet is refused by the server; the password is asked again because
 * the role decides who may write.
 */
export function OwnRoleForm({ role, reauthConfirmed }: { role: Role; reauthConfirmed: boolean }) {
  const t = useTranslations();

  return (
    <RecordForm
      action={updateOwnRole}
      submitLabel={t("settings.changeRole")}
      variant="secondary"
      resetOnSuccess={false}
      testId="own-role"
    >
      {(errors, params) => (
        <FormGrid>
          <RoleField role={role} />
          <ChangeReasonField error={errors.reason} />
          <div className="sm:col-span-2">
            <ReauthField errors={errors} params={params} confirmed={reauthConfirmed} />
          </div>
        </FormGrid>
      )}
    </RecordForm>
  );
}

/**
 * Another account's name, identifier and role.
 *
 * Not rendered for one's own row: that account is the profile card above.
 */
export function ManagedProfileForm({
  accountId,
  name,
  username,
  email,
  role,
  reauthConfirmed,
  lockIdentity = false,
}: {
  accountId: string;
  name: string;
  username: string | null;
  email: string | null;
  role: Role;
  reauthConfirmed: boolean;
  /** The person also sits in another fleet: the role here can change, the sign-in cannot. */
  lockIdentity?: boolean;
}) {
  const t = useTranslations();

  return (
    <RecordForm
      action={updateManagedProfile}
      submitLabel={t("common.save")}
      resetOnSuccess={false}
      testId={`profile-${accountId}`}
    >
      {(errors, params) => (
        <FormGrid>
          <input type="hidden" name="id" value={accountId} />
          {lockIdentity ? (
            <>
              <input type="hidden" name="name" value={name} />
              <input type="hidden" name="username" value={username ?? ""} />
              <input type="hidden" name="email" value={email ?? ""} />
            </>
          ) : (
            <ProfileFields name={name} username={username} email={email} errors={errors} />
          )}
          <RoleField role={role} />
          <ChangeReasonField error={errors.reason} />
          <div className="sm:col-span-2">
            <ReauthField errors={errors} params={params} confirmed={reauthConfirmed} />
          </div>
        </FormGrid>
      )}
    </RecordForm>
  );
}

function ProfileFields({
  name,
  username,
  email,
  errors,
}: {
  name: string;
  username: string | null;
  email: string | null;
  errors: Record<string, string>;
}) {
  const t = useTranslations();

  return (
    <>
      <LabelledField
        label={t("driver.name")}
        error={fieldMessage(t, errors, "name")}
        render={(control) => (
          <Input
            {...control}
            name="name"
            required
            maxLength={200}
            defaultValue={name}
            data-testid="profile-name"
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
            defaultValue={username ?? ""}
            data-testid="profile-username"
          />
        )}
      />
      <LabelledField
        label={t("common.optional", { label: t("auth.email") })}
        error={fieldMessage(t, errors, "email")}
        className="sm:col-span-2"
        render={(control) => (
          <Input
            {...control}
            name="email"
            type="email"
            maxLength={200}
            defaultValue={email ?? ""}
            data-testid="profile-email"
          />
        )}
      />
    </>
  );
}

function RoleField({ role }: { role: Role }) {
  const t = useTranslations();

  return (
    <LabelledField
      label={t("field.role")}
      render={(control) => (
        <EnumSelect
          {...control}
          namespace="role"
          values={membersOf(Role)}
          name="role"
          defaultValue={role}
          data-testid="profile-role"
        />
      )}
    />
  );
}
