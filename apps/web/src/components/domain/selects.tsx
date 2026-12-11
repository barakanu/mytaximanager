import type { ComponentProps } from "react";
import { useTranslations } from "next-intl";
import {
  Account,
  type ShortfallReason,
  expenseCategoriesForEntry,
  membersOf,
  offeredShortfallReasons,
  type ExpenseCategory,
} from "@mtm/domain";
import { Select } from "@/components/ui/field";
import { driverName } from "@/lib/names";
import { type EnumNamespace, type EnumValue, enumLabel } from "@mtm/platform/i18n";

/**
 * The selects every money form draws.
 *
 * Thirteen account selects, five motorcycle selects, seven driver selects and
 * three category selects were written inline, each with its own empty option
 * — some a typed em dash, read aloud as "em dash", translatable by nobody.
 * Each of them is one component now, with one wording for the empty choice,
 * so a form cannot offer a select the others do not.
 *
 * Each takes what `LabelledField` hands its control (id, description,
 * validity) plus the usual `name` / `value` / `defaultValue` / `onChange`.
 * No `"use client"`: a select follows whichever component renders it.
 */
type SelectProps = ComponentProps<typeof Select>;

/**
 * A choice among the values of one of the domain's vocabularies, each option
 * labelled by its catalogue key (`enumLabel`). `values` says which, and in
 * what order: all of an enum's members, or those a form offers.
 *
 * `empty="choose"` opens on the catalogue's empty choice, for a select that
 * has no sensible default.
 */
export function EnumSelect<Namespace extends EnumNamespace>({
  namespace,
  values,
  empty,
  ...props
}: SelectProps & {
  namespace: Namespace;
  values: readonly EnumValue<Namespace>[];
  empty?: "choose";
}) {
  const t = useTranslations();
  return (
    <Select {...props}>
      {empty ? <option value="">{t("common.choose")}</option> : null}
      {values.map((value) => (
        <option key={value} value={value}>
          {enumLabel(t, namespace, value)}
        </option>
      ))}
    </Select>
  );
}

/** The two accounts money moves through. */
export function AccountSelect(props: SelectProps) {
  return <EnumSelect namespace="account" values={membersOf(Account)} {...props} />;
}

/**
 * The categories a cost may be recorded under. A correction of a record whose
 * category is no longer offered for entry keeps it listed, so the select
 * shows what the correction would send.
 */
export function ExpenseCategorySelect({
  keep,
  ...props
}: SelectProps & { keep?: ExpenseCategory | null }) {
  const offered = expenseCategoriesForEntry();
  const categories = keep && !offered.includes(keep) ? [keep, ...offered] : offered;
  return <EnumSelect namespace="expenseCategory" values={categories} {...props} />;
}

/**
 * Why a day fell short, or brought nothing in. The empty choice is the first
 * line. A reason a dated period already says is not offered where the period
 * is the answer (`offeredShortfallReasons`); a correction of a record that
 * carries one keeps it listed, so the select shows what the correction sends.
 */
export function ShortfallReasonSelect({
  withTakings = true,
  keep,
  ...props
}: SelectProps & {
  /** The day brought something in: false on the form for a day without takings. */
  withTakings?: boolean;
  keep?: ShortfallReason | null;
}) {
  const offered = offeredShortfallReasons(withTakings);
  const reasons = keep && !offered.includes(keep) ? [keep, ...offered] : offered;
  return <EnumSelect namespace="shortfallReason" values={reasons} empty="choose" {...props} />;
}

/**
 * A motorcycle, by number. `empty` names what choosing none means on this
 * form: a general cost, the whole fleet, or nothing at all — or, absent, that
 * one must be chosen.
 *
 * A motorcycle that carries its `rider` is named with them — "Moto 21 · Lise
 * Meitner", "Moto 25 · free" — for a form about who rides what, where that
 * line is the point of the choice.
 */
export function MotorcycleSelect({
  motorcycles,
  empty,
  ...props
}: SelectProps & {
  motorcycles: readonly {
    id: string;
    number: number;
    /** Who rides it today: `null` for nobody, `""` when anonymised. */
    rider?: string | null;
  }[];
  empty?: "generalCost" | "wholeFleet" | "none" | "choose";
}) {
  const t = useTranslations();
  const emptyLabel =
    empty === "generalCost"
      ? t("expense.generalCost")
      : empty === "wholeFleet"
        ? t("task.general")
        : empty === "none"
          ? t("common.none")
          : empty === "choose"
            ? t("common.choose")
            : null;
  return (
    <Select {...props}>
      {emptyLabel !== null ? (
        <option value="" {...(empty === "choose" ? { disabled: true } : {})}>
          {emptyLabel}
        </option>
      ) : null}
      {motorcycles.map((motorcycle) => (
        <option key={motorcycle.id} value={motorcycle.id}>
          {motorcycle.rider === undefined
            ? t("motorcycle.label", { number: motorcycle.number })
            : motorcycle.rider === null
              ? t("driver.motorcycleFree", { number: motorcycle.number })
              : t("driver.motorcycleRiddenBy", {
                  number: motorcycle.number,
                  name: driverName(motorcycle.rider, t),
                })}
        </option>
      ))}
    </Select>
  );
}

/** A driver, by name; `empty` as for the motorcycles. */
export function DriverSelect({
  drivers,
  empty,
  ...props
}: SelectProps & {
  drivers: readonly { id: string; name: string }[];
  empty?: "none" | "choose";
}) {
  const t = useTranslations("common");
  return (
    <Select {...props}>
      {empty ? (
        <option value="" {...(empty === "choose" ? { disabled: true } : {})}>
          {empty === "none" ? t("none") : t("choose")}
        </option>
      ) : null}
      {drivers.map((driver) => (
        <option key={driver.id} value={driver.id}>
          {driver.name}
        </option>
      ))}
    </Select>
  );
}

/** A partner, by name, with a choice to make first. */
export function PartnerSelect({
  partners,
  ...props
}: SelectProps & { partners: readonly { id: string; name: string }[] }) {
  const t = useTranslations("common");
  return (
    <Select {...props}>
      <option value="" disabled>
        {t("choose")}
      </option>
      {partners.map((partner) => (
        <option key={partner.id} value={partner.id}>
          {partner.name}
        </option>
      ))}
    </Select>
  );
}
