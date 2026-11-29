import type { ReactNode } from "react";
import type { Route } from "next";
import { useFormatter, useTranslations } from "next-intl";
import { dateToBusinessDay } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { Badge } from "@/components/ui/badge";
import { EntityLink } from "@/components/ui/entity-link";
import { PageHeader } from "@/components/ui/page";

/**
 * The head of a record's own page.
 *
 * Every record page used to be titled with its subject alone — "Moto 3", a
 * partner's name, a date — and a reader who followed a journal line landed on
 * a page that never said whether they were looking at a day's takings, a sale
 * or a payout. The kind goes above the title, in the words the journal uses
 * for it, so the two screens name one thing the same way.
 *
 * The way back is a link to the list the record belongs to, named after that
 * screen. The phone's header already shows the section; this is the control a
 * thumb reaches without going through the menu, and it says where it leads.
 *
 * The record's day, under the title, leads to that day's screen: the day is
 * a named thing like the motorcycle and the driver, and the other records of
 * that day are read there.
 *
 * A voided record wears the badge the lists give it, opposite the title: the
 * struck-through amount below says the same thing, but not to a screen reader.
 *
 * Rendered on the server, like everything on a record's page that is read
 * rather than interacted with.
 */

export type RecordKind =
  | "REVENUE"
  | "EXPENSE"
  | "CONTRIBUTION"
  | "REPAYMENT"
  | "SALE"
  | "PAYOUT"
  | "TRANSFER"
  | "ADJUSTMENT";

export function RecordHeader({
  kind,
  title,
  date,
  description,
  voided = false,
  back,
  actions,
}: {
  /**
   * Which kind of record it is, in the journal's word for it; or, for a record
   * the journal has no word for — a debt, which is a supplier's balance or an
   * advance — the label it goes by.
   */
  kind: RecordKind | { readonly label: string };
  title: ReactNode;
  /** The record's own day. */
  date: Date;
  /** Said of that day under the title, when the bare date does not say what it is. */
  description?: string;
  voided?: boolean;
  /** The list the record belongs to: where the way back leads, and its name. */
  back: { readonly href: Route; readonly screen: string };
  /** Sits opposite the title, beside the voided badge when there is one. */
  actions?: ReactNode;
}) {
  const t = useTranslations();
  const format = useFormatter();

  return (
    <PageHeader
      back={{ ...back, testId: "record-back" }}
      eyebrow={
        <span data-testid="record-kind">
          {typeof kind === "string" ? enumLabel(t, "ledgerKind", kind) : kind.label}
        </span>
      }
      title={title}
      description={
        description ?? (
          <EntityLink entity={{ kind: "day", day: dateToBusinessDay(date) }} tone="quiet">
            {format.dateTime(date, "dayFull")}
          </EntityLink>
        )
      }
      actions={
        voided || actions ? (
          <>
            {voided ? <Badge tone="neutral">{t("correction.voided")}</Badge> : null}
            {actions}
          </>
        ) : undefined
      }
    />
  );
}
