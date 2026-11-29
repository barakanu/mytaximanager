import { Fragment, type ReactNode } from "react";
import type { Route } from "next";
import { useFormatter, useTranslations } from "next-intl";
import type { BusinessDay } from "@mtm/domain";
import { formatDay } from "@/lib/day";
import { accountName, driverName } from "@/lib/names";
import { dayHref, debtHref, driverHref, motorcycleHref, partnerHref } from "@/lib/routes";
import { TextLink } from "./text-link";
import { between } from "@/components/domain/row-parts";

/**
 * Something the books name, as a link to its own page.
 *
 * A motorcycle, a driver, a partner, a debt or a day was written as plain
 * text on most of the screens that named it — a record's facts, a report's
 * rows, the week's grid — and the reader who wanted to know more about it
 * went back to the menu and looked for it again. Everything named is now a
 * way to it, drawn by this one component on the address builders of
 * `@/lib/routes`, so a name and where it leads cannot drift apart from one
 * screen to the next.
 *
 * The label is the one every screen writes: "Moto 7", a driver's name or
 * "Anonymised driver", the day in words. `children` replaces it where a
 * screen needs a shorter form (a column's day of the month).
 */

export type Entity =
  | { readonly kind: "motorcycle"; readonly id: string; readonly number: number }
  | { readonly kind: "driver"; readonly id: string; readonly name: string | null }
  | { readonly kind: "partner"; readonly id: string; readonly name: string | null }
  | { readonly kind: "debt"; readonly id: string; readonly label: string }
  | { readonly kind: "day"; readonly day: BusinessDay };

/** Where an entity is read: its own page, or the day's entry screen for a day. */
export function entityHref(entity: Entity): Route {
  switch (entity.kind) {
    case "motorcycle":
      return motorcycleHref(entity.id);
    case "driver":
      return driverHref(entity.id);
    case "partner":
      return partnerHref(entity.id);
    case "debt":
      return debtHref(entity.id);
    case "day":
      return dayHref(entity.day);
  }
}

/** The testid an entity's link carries, so a suite finds it by what it names. */
function entityTestId(entity: Entity): string {
  return entity.kind === "day" ? `day-link-${entity.day}` : `${entity.kind}-link-${entity.id}`;
}

export function EntityLink({
  entity,
  children,
  tone,
  standalone,
  className,
}: {
  entity: Entity;
  /** A shorter label than the one every screen writes, when a screen needs one. */
  children?: ReactNode;
  tone?: "plain" | "quiet";
  standalone?: boolean;
  className?: string;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const label = children ?? entityLabel(entity, t, (day) => formatDay(format, day, "dayLong"));
  return (
    <TextLink
      href={entityHref(entity)}
      tone={tone}
      standalone={standalone}
      className={className}
      data-testid={entityTestId(entity)}
    >
      {label}
    </TextLink>
  );
}

type LabelTranslator = ((key: "motorcycle.label", values: { number: number }) => string) &
  ((key: "settings.erasedAccount" | "driver.anonymized") => string);

/** The name every screen gives an entity. */
function entityLabel(
  entity: Entity,
  t: LabelTranslator,
  dayLabel: (day: BusinessDay) => string,
): string {
  switch (entity.kind) {
    case "motorcycle":
      return t("motorcycle.label", { number: entity.number });
    case "driver":
      return driverName(entity.name, t);
    case "partner":
      return accountName(entity.name, t);
    case "debt":
      return entity.label;
    case "day":
      return dayLabel(entity.day);
  }
}

/**
 * What a record concerns — a motorcycle, a driver, both — each a link,
 * joined the way a row joins its parts, or `fallback` when it names nothing.
 */
export function EntityLinks({
  entities,
  fallback,
}: {
  entities: readonly (Entity | null)[];
  fallback: ReactNode;
}) {
  const t = useTranslations();
  const named = entities.filter((entity): entity is Entity => entity !== null);
  if (named.length === 0) return <>{fallback}</>;
  return (
    <>
      {named.map((entity, index) => (
        <Fragment key={entityTestId(entity)}>
          {index > 0 ? between(t("common.separator")) : null}
          <EntityLink entity={entity} tone="quiet" />
        </Fragment>
      ))}
    </>
  );
}
