import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import type { MotorcycleSummary, Rider, SaleRecord } from "@mtm/services";
import { Badge } from "@/components/ui/badge";
import { Icon } from "@/components/ui/icon";
import { RecordRow } from "@/components/ui/record-row";
import { Plate } from "@/components/domain/plate";
import { Joined } from "@/components/domain/row-parts";
import { driverName } from "@/lib/names";
import { motorcycleHref } from "@/lib/routes";
import { MOTORCYCLE_STATUS_TONE, PERIOD_TONE } from "@/lib/status-tone";
import { formatDay } from "@/lib/day";
import { reportFormatter } from "@/lib/report-format";
import { enumLabel } from "@mtm/platform/i18n";
import { makeAndModel } from "./motorcycle-identity";
import { loadFleetTerms } from "@/lib/fleet-terms.server";

/**
 * One motorcycle on the fleet's list: what it is, who rides it and since
 * when, opening its own page. An archived one says when it left and what it
 * fetched instead.
 *
 * A badge is a state, not a decoration: a motorcycle sold, or one at the
 * garage — read from the stand-down it is in today, never from a stored
 * status — is marked; one working normally is the default and wears nothing,
 * which is what leaves a phone-width row the room to name its rider.
 */
export async function MotorcycleRow({
  motorcycle,
  rider,
  sale,
  archived = false,
}: {
  motorcycle: MotorcycleSummary;
  rider: Rider | null;
  sale: SaleRecord | null;
  archived?: boolean;
}) {
  const t = await getTranslations();
  const format = await getFormatter();
  const locale = await getLocale();
  const { currency } = await loadFleetTerms();
  const money = reportFormatter({ locale, currency, format, t });

  // The plate says which motorcycle; the title says what it is.
  const title = makeAndModel(motorcycle) || t("motorcycle.label", { number: motorcycle.number });

  const meta = archived
    ? [
        motorcycle.plate,
        motorcycle.leftServiceOn
          ? t("motorcycle.leftOnDate", { date: formatDay(format, motorcycle.leftServiceOn) })
          : null,
        sale ? (
          <span key="sale" data-testid="archived-sale">
            {t("sale.soldFor", {
              amount: money.exact(sale.amount),
              date: format.dateTime(sale.date, "dayNumeric"),
            })}
          </span>
        ) : null,
      ]
    : [
        // The one thing left to do with a sold motorcycle, said where it is
        // seen. On the second line rather than as a pill: a pill that long
        // left a phone-width row no room for the motorcycle's own name.
        motorcycle.status === "SOLD" && sale === null ? (
          <span
            key="price"
            className="text-critical inline-flex items-center gap-1 font-medium"
            data-testid="sale-price-missing"
          >
            <Icon name="alert" size="1em" />
            {t("motorcycle.salePriceMissingShort")}
          </span>
        ) : null,
        // The rider before the plate: who is on it is what the fleet is
        // scanned for; the plate is what it is looked up by.
        rider ? driverName(rider.driverName, t) : t("motorcycle.noRiderShort"),
        motorcycle.plate,
        motorcycle.enteredServiceOn
          ? t("motorcycle.sinceDate", { date: formatDay(format, motorcycle.enteredServiceOn) })
          : t("motorcycle.notInService"),
      ];

  // Only a state that is not the ordinary one wears a pill.
  const badge =
    motorcycle.status !== "ACTIVE" ? (
      <Badge tone={MOTORCYCLE_STATUS_TONE[motorcycle.status]}>
        {enumLabel(t, "motorcycleStatus", motorcycle.status)}
      </Badge>
    ) : motorcycle.standDown ? (
      <Badge tone={PERIOD_TONE} testId={`at-garage-${motorcycle.number}`}>
        {t("standDown.badge")}
      </Badge>
    ) : undefined;

  return (
    <RecordRow
      href={motorcycleHref(motorcycle.id)}
      leading={<Plate number={motorcycle.number} className={archived ? "opacity-60" : undefined} />}
      title={title}
      meta={<Joined parts={meta} />}
      badge={badge}
      // Under the second line on a phone: beside it, "Au garage" left the
      // rider, the plate and the date a column that broke the plate in two.
      stackBadge
      muted={archived}
      testId={`fleet-${motorcycle.number}`}
    />
  );
}
