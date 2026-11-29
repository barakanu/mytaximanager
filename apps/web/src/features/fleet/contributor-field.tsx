import { useState } from "react";
import { useTranslations } from "next-intl";
import { businessDayOrNull } from "@mtm/domain";
import { LabelledField, Select } from "@/components/ui/field";
import { fieldMessage } from "@/lib/messages";
import { useFleetTerms } from "@/lib/use-fleet-terms";

/**
 * Which capital partner brought a motorcycle — bought it with their own
 * money, or owned it before the books — so that its price counts as their
 * contribution in kind. "Nobody: the fleet's money bought it" comes first.
 *
 * A motorcycle bought before the books' first day was bought with an owner's
 * money, since the books hold none of it: in a fleet with a single capital
 * partner it is offered as theirs until the manager chooses otherwise. Left
 * unsaid, the owner of a fleet that opened its books with three motorcycles
 * read a share of nothing in a net worth of three motorcycles. No
 * `"use client"`: it follows the form that renders it.
 */
export function ContributorField({
  partners,
  acquiredOn,
  stored,
  errors,
}: {
  partners: readonly { readonly id: string; readonly name: string }[];
  /** The purchase date as typed in the same form. */
  acquiredOn: string;
  /** Who the motorcycle names already, on a correction; absent on a new one. */
  stored?: string | null;
  errors: Record<string, string>;
}) {
  const t = useTranslations();
  const { activityStartsOn } = useFleetTerms();
  // Null until the manager picks: what is offered may still follow the date.
  const [chosen, setChosen] = useState<string | null>(stored === undefined ? null : (stored ?? ""));
  if (partners.length === 0) return null;
  const bought = businessDayOrNull(acquiredOn);
  const beforeTheBooks = bought !== null && activityStartsOn !== null && bought < activityStartsOn;
  const offered = partners.length === 1 && beforeTheBooks ? partners[0]!.id : "";
  return (
    <LabelledField
      label={t("motorcycle.contributedBy")}
      hint={t("motorcycle.contributedByHelp")}
      error={fieldMessage(t, errors, "contributedById")}
      render={(control) => (
        <Select
          {...control}
          name="contributedById"
          value={chosen ?? offered}
          onChange={(event) => setChosen(event.target.value)}
          data-testid="contributed-by"
        >
          <option value="">{t("motorcycle.contributedByNone")}</option>
          {partners.map((partner) => (
            <option key={partner.id} value={partner.id}>
              {partner.name}
            </option>
          ))}
        </Select>
      )}
    />
  );
}
