import { type DebtParty, debtPartyName } from "@mtm/domain";

/**
 * The name shown for an account or a driver, including one that has none left.
 *
 * Erasing an account and anonymising a driver both blank the name and keep the
 * row, so the records it authored or rode for still point at something. The row
 * is there and its name is "": a truthiness test on the row, or `??` on the
 * name, never falls back, and the screen shows a gap where a person was. This
 * is the one place the fallback is written.
 */

/** Only the two keys, so a translator of the whole catalogue fits on either side. */
export type NameTranslator = (key: "settings.erasedAccount" | "driver.anonymized") => string;

/** An account's name, or "Erased account". */
export function accountName(name: string | null | undefined, t: NameTranslator): string {
  return name?.trim() ? name : t("settings.erasedAccount");
}

/** A driver's name, or "Anonymised driver". */
export function driverName(name: string | null | undefined, t: NameTranslator): string {
  return name?.trim() ? name : t("driver.anonymized");
}

/** The keys a debt's party is named with, so a translator of the whole catalogue fits. */
type PartyTranslator = NameTranslator &
  ((key: "driver.gone", values: { readonly name: string }) => string);

/** A debt's party, with whether its driver has left the fleet when the read says. */
type LabelledParty = DebtParty & {
  readonly driver?: { readonly name: string; readonly status?: string } | null;
};

/**
 * A debt's other side: the supplier named on it, or the driver who took it —
 * "(parti)" beside a driver who has left, whose advances stay owed after they
 * go and are read without the card the day's screen drew for them.
 *
 * `debtPartyName` in the domain answers `null` for a driver since anonymised,
 * because the domain has no translator. The fallback belongs here with the
 * other two, and this is the one place it is written.
 */
export function debtPartyLabel(debt: LabelledParty, t: PartyTranslator): string {
  const name = debtPartyName(debt);
  if (name === null) return t("driver.anonymized");
  const gone = !debt.counterparty?.trim() && debt.driver?.status === "LEFT";
  return gone ? t("driver.gone", { name }) : name;
}
