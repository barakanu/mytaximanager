"use client";

import { useTranslations } from "next-intl";
import type { PlatformProfile } from "@mtm/domain";
import { savePlatformProfile } from "@/app/actions/platform";
import { RecordForm } from "@/components/domain/record-form";
import { FormGrid, Input, LabelledField, Select, Textarea } from "@/components/ui/field";
import { ReauthField } from "@/features/identity/reauth-field";
import { fieldMessage } from "@/lib/messages";

type TextField = Exclude<keyof PlatformProfile, "vatRegime" | "vatRatePercent">;

/**
 * The platform's coordinates, edited whole: how fleets pay, how they reach
 * someone, who sells. Saving asks for the operator's password again — where
 * fleets send their money is not a thing a borrowed session should change.
 */
export function PlatformProfileForm({
  profile,
  reauthConfirmed,
}: {
  profile: PlatformProfile;
  reauthConfirmed: boolean;
}) {
  const t = useTranslations("admin");
  const all = useTranslations();

  const text = (
    errors: Record<string, string>,
    name: TextField,
    label: string,
    options: { hint?: string; type?: "email" | "tel"; rows?: number; maxLength: number },
  ) => (
    <LabelledField
      label={label}
      {...(options.hint ? { hint: options.hint } : {})}
      error={fieldMessage(all, errors, name)}
      render={(control) =>
        options.rows ? (
          <Textarea
            {...control}
            name={name}
            rows={options.rows}
            maxLength={options.maxLength}
            defaultValue={profile[name] ?? ""}
            data-testid={`profile-${name}`}
          />
        ) : (
          <Input
            {...control}
            name={name}
            type={options.type ?? "text"}
            maxLength={options.maxLength}
            defaultValue={profile[name] ?? ""}
            data-testid={`profile-${name}`}
          />
        )
      }
    />
  );

  return (
    <RecordForm
      action={savePlatformProfile}
      submitLabel={all("common.save")}
      resetOnSuccess={false}
      successLabel={t("profileSaved")}
      testId="platform-profile"
    >
      {(errors, params) => (
        <div className="flex flex-col gap-8">
          <section className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h2 className="text-lg font-semibold">{t("profilePayTitle")}</h2>
              <p className="text-ink-muted text-sm">{t("profilePayLead")}</p>
            </div>
            <FormGrid>
              <div className="sm:col-span-2">
                {text(errors, "paymentMobileMoney", t("profileMobileMoney"), {
                  hint: t("profileMobileMoneyHint"),
                  rows: 3,
                  maxLength: 1000,
                })}
              </div>
              {text(errors, "paymentIban", t("profileIban"), { maxLength: 64 })}
              {text(errors, "paymentAccountName", t("profileAccountName"), { maxLength: 200 })}
              <div className="sm:col-span-2">
                {text(errors, "paymentInstructions", t("profileInstructions"), {
                  hint: t("profileInstructionsHint"),
                  rows: 2,
                  maxLength: 1000,
                })}
              </div>
            </FormGrid>
          </section>

          <section className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h2 className="text-lg font-semibold">{t("profileSupportTitle")}</h2>
              <p className="text-ink-muted text-sm">{t("profileSupportLead")}</p>
            </div>
            <FormGrid>
              {text(errors, "supportEmail", t("profileSupportEmail"), {
                type: "email",
                maxLength: 254,
              })}
              {text(errors, "supportWhatsapp", t("profileSupportWhatsapp"), {
                hint: t("profileSupportWhatsappHint"),
                type: "tel",
                maxLength: 40,
              })}
              <div className="sm:col-span-2">
                {text(errors, "notifyEmail", t("profileNotifyEmail"), {
                  hint: t("profileNotifyEmailHint"),
                  type: "email",
                  maxLength: 254,
                })}
              </div>
            </FormGrid>
          </section>

          <section className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h2 className="text-lg font-semibold">{t("profileLegalTitle")}</h2>
              <p className="text-ink-muted text-sm">{t("profileLegalLead")}</p>
            </div>
            <FormGrid>
              {text(errors, "legalName", t("profileLegalName"), { maxLength: 200 })}
              {text(errors, "legalEmail", t("profileLegalEmail"), {
                type: "email",
                maxLength: 254,
              })}
              <div className="sm:col-span-2">
                {text(errors, "legalAddress", t("profileLegalAddress"), {
                  rows: 3,
                  maxLength: 500,
                })}
              </div>
              {text(errors, "legalForm", t("profileLegalForm"), { maxLength: 100 })}
              {text(errors, "legalSiret", t("profileLegalSiret"), {
                hint: t("profileLegalSiretHint"),
                maxLength: 40,
              })}
              {text(errors, "legalRcs", t("profileLegalRcs"), { maxLength: 100 })}
              {text(errors, "legalVatNumber", t("profileLegalVatNumber"), { maxLength: 40 })}
              <LabelledField
                label={t("profileVatRegime")}
                error={fieldMessage(all, errors, "vatRegime")}
                render={(control) => (
                  <Select
                    {...control}
                    name="vatRegime"
                    defaultValue={profile.vatRegime}
                    data-testid="profile-vatRegime"
                  >
                    <option value="export">{t("profileVatExport")}</option>
                    <option value="franchise">{t("profileVatFranchise")}</option>
                    <option value="standard">{t("profileVatStandard")}</option>
                  </Select>
                )}
              />
              <LabelledField
                label={t("profileVatRate")}
                hint={t("profileVatRateHint")}
                error={fieldMessage(all, errors, "vatRatePercent")}
                render={(control) => (
                  <Input
                    {...control}
                    name="vatRatePercent"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={100}
                    step={1}
                    defaultValue={profile.vatRatePercent}
                    data-testid="profile-vatRatePercent"
                  />
                )}
              />
            </FormGrid>
          </section>

          <ReauthField errors={errors} params={params} confirmed={reauthConfirmed} />
        </div>
      )}
    </RecordForm>
  );
}
