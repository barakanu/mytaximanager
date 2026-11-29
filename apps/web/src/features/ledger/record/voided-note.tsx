import { useFormatter, useTranslations } from "next-intl";
import { type NameTranslator, accountName } from "@/lib/names";

type VoidTranslator = NameTranslator &
  ((
    key: "correction.voidedOnBy" | "correction.voidedOn",
    values: { date: string; name?: string },
  ) => string);

/**
 * "Cancelled on {date} by {name}", or without the name when no account is on
 * the record; an erased account is named as one (`accountName`) rather than
 * dropped, which read as a void nobody made. The one wording of it, for the
 * note below and for the lists that say it in a row's meta line.
 */
export function voidedWording(
  t: VoidTranslator,
  date: string,
  voidedBy: { readonly name: string } | null,
): string {
  return voidedBy
    ? t("correction.voidedOnBy", { date, name: accountName(voidedBy.name, t) })
    : t("correction.voidedOn", { date });
}

/**
 * When a record was cancelled, by whom, and why.
 *
 * A struck-through row with "cancelled on 3 September" answers none of the
 * questions a partner reading it has. The reason and the author were always
 * recorded — a void cannot be made without a reason — and are shown wherever
 * a cancelled record is.
 *
 * Rendered on the server: read, never interacted with.
 */
export function VoidedNote({
  voidedAt,
  voidedBy,
  reason,
  className,
}: {
  voidedAt: Date;
  voidedBy: { readonly name: string } | null;
  reason: string | null;
  className?: string;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const date = format.dateTime(voidedAt, "instantNumeric");

  return (
    <span className={className ?? "text-ink-faint flex flex-col gap-1 text-xs"}>
      <span>{voidedWording(t, date, voidedBy)}</span>
      {reason ? <span className="italic">{t("correction.voidedBecause", { reason })}</span> : null}
    </span>
  );
}
