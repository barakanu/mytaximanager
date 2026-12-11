"use client";

import { useLocale, useTranslations } from "next-intl";
import { Input, LabelledField, Select } from "@/components/ui/field";
import { fieldMessage } from "@/lib/messages";

/**
 * Where the zones a fleet commonly starts from are read: by the countries
 * that keep that clock, never by a city's name nobody there would type.
 * The offset is the code's to write, the countries the catalogue's.
 */
const ZONES = [
  { zone: "Africa/Abidjan", offset: "GMT", key: "fleetChoice.zoneGmt" },
  { zone: "Africa/Lagos", offset: "GMT+1", key: "fleetChoice.zoneWestCentral" },
  { zone: "Africa/Lubumbashi", offset: "GMT+2", key: "fleetChoice.zoneCentral" },
  { zone: "Africa/Nairobi", offset: "GMT+3", key: "fleetChoice.zoneEast" },
  { zone: "Europe/Paris", offset: "CET", key: "fleetChoice.zoneParis" },
  { zone: "UTC", offset: "UTC", key: "fleetChoice.zoneUtc" },
] as const;

/** The currencies a fleet's books start in; the franc zone first. */
const CURRENCIES = ["XOF", "XAF", "GNF", "CDF", "GHS", "NGN", "EUR", "USD"] as const;

/**
 * A new fleet's own choices: its name, the clock its days follow, the
 * currency its books are kept in, and where the platform reaches its owner.
 * Shared by the public signup and by a second fleet opened from Settings.
 */
export function FleetChoiceFields({ errors }: { errors: Record<string, string> }) {
  const t = useTranslations();
  const locale = useLocale();
  const currencyName = new Intl.DisplayNames([locale], { type: "currency" });
  return (
    <>
      <LabelledField
        label={t("marketing.signupFleet")}
        hint={t("fleetChoice.nameHint")}
        error={fieldMessage(t, errors, "fleetName")}
        render={(control) => (
          <Input
            {...control}
            name="fleetName"
            required
            maxLength={120}
            autoComplete="organization"
          />
        )}
      />
      <LabelledField
        label={t("marketing.signupTimeZone")}
        render={(control) => (
          <Select {...control} name="timeZone" required defaultValue="Africa/Abidjan">
            {ZONES.map(({ zone, offset, key }) => (
              <option key={zone} value={zone}>
                {t(key, { offset })}
              </option>
            ))}
          </Select>
        )}
      />
      <LabelledField
        label={t("marketing.signupCurrency")}
        hint={t("fleetChoice.currencyHint")}
        error={fieldMessage(t, errors, "currencyCode")}
        render={(control) => (
          <Select {...control} name="currencyCode" required defaultValue="XOF">
            {CURRENCIES.map((code) => (
              <option key={code} value={code}>
                {t("fleetChoice.currencyOption", { name: currencyName.of(code) ?? code, code })}
              </option>
            ))}
          </Select>
        )}
      />
      <ContactPhoneField errors={errors} />
    </>
  );
}

/** Where the platform reaches the fleet's owner, as they write it. */
export function ContactPhoneField({
  errors,
  defaultValue,
}: {
  errors: Record<string, string>;
  defaultValue?: string;
}) {
  const t = useTranslations();
  return (
    <LabelledField
      label={t("common.optional", { label: t("fleetChoice.phone") })}
      hint={t("fleetChoice.phoneHint")}
      error={fieldMessage(t, errors, "contactPhone")}
      render={(control) => (
        <Input
          {...control}
          name="contactPhone"
          type="tel"
          autoComplete="tel"
          maxLength={40}
          defaultValue={defaultValue}
        />
      )}
    />
  );
}
