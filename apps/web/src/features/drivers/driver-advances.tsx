import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { formatMoney } from "@mtm/domain";
import type { DriverAdvances } from "@mtm/services";
import { Icon } from "@/components/ui/icon";
import { SectionHeader } from "@/components/ui/page";
import { RecordList, RecordRow } from "@/components/ui/record-row";
import { Money } from "@/components/domain/money";
import { formatDay } from "@/lib/day";
import { fleetTerms } from "@/lib/fleet-terms";
import { debtHref, hrefWith } from "@/lib/routes";
import { ButtonLink } from "@/components/ui/button";
import { TextLink, textLinkClass } from "@/components/ui/text-link";
import { whatsappChatHref } from "@/lib/whatsapp";

/**
 * Where the next advance is decided: what a driver has not yet brought back,
 * advance by advance, each opening its own page where it is collected or
 * written off — then the way to all of theirs on the debts screen
 * (`/debts?driver=`) and, for the manager, to a new one opened in their name
 * (`/debts/new?driver=`). When they still owe and a phone is on file, WhatsApp
 * opens with the amount already written — the evening nudge typed by hand
 * before.
 *
 * Read by driver, not through the motorcycle they ride: a driver who has left
 * rides nothing and has no card on the day's screen, and the advances they
 * still owe would otherwise be on no screen at all but the debts list.
 */
export async function DriverAdvancesLink({
  driverId,
  owed,
  canLend,
  phone,
}: {
  driverId: string;
  owed: DriverAdvances | null;
  /** The manager, and the driver still with the fleet: a new advance is offered. */
  canLend: boolean;
  /** Manager-only contact number, for the WhatsApp nudge when something is owed. */
  phone?: string | null;
}) {
  const [t, format, locale] = await Promise.all([getTranslations(), getFormatter(), getLocale()]);
  const title = owed ? t("driver.openAdvanceLabel", { count: owed.count }) : t("driver.advances");
  const nudge =
    owed && phone
      ? whatsappChatHref(
          phone,
          t("driver.whatsappOwed", {
            amount: formatMoney(owed.outstanding, fleetTerms().currency, locale),
          }),
        )
      : null;
  const links = (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
      <TextLink
        href={hrefWith("/debts", { driver: driverId })}
        standalone
        data-testid="driver-advances-all"
      >
        {t("driver.seeAdvances")}
      </TextLink>
      {nudge ? (
        <a
          href={nudge}
          target="_blank"
          rel="noopener noreferrer"
          className={textLinkClass({ standalone: true })}
          data-testid="driver-whatsapp-owed"
        >
          <Icon name="phone" size="1.05em" />
          {t("driver.shareWhatsapp")}
        </a>
      ) : null}
      {canLend ? (
        <ButtonLink
          href={hrefWith("/debts/new", { driver: driverId })}
          variant="secondary"
          size="sm"
          icon="plus"
          data-testid="driver-new-advance"
        >
          {t("driver.newAdvance")}
        </ButtonLink>
      ) : null}
    </div>
  );
  if (!owed) {
    return (
      <section className="flex flex-col gap-3" data-testid="driver-advances-link">
        <SectionHeader title={title} />
        <p className="text-ink-faint text-sm">{t("debt.noAdvancesOutstanding")}</p>
        {links}
      </section>
    );
  }
  return (
    <section className="flex flex-col gap-3" data-testid="driver-advances-link">
      <SectionHeader
        title={title}
        action={
          <span className="text-warning text-base font-semibold tabular-nums">
            <Money amount={owed.outstanding} />
          </span>
        }
      />
      <RecordList label={title}>
        {owed.advances.map((advance) => (
          <RecordRow
            key={advance.debtId}
            href={debtHref(advance.debtId)}
            leading={<Icon name="debts" size="1.25rem" className="text-warning" />}
            title={t(advance.kind === "ARREARS" ? "debt.shortfallOf" : "debt.advanceOf", {
              date: formatDay(format, advance.openedOn),
            })}
            amount={<Money amount={advance.outstanding} />}
            testId={`driver-advance-${advance.debtId}`}
          />
        ))}
      </RecordList>
      {links}
    </section>
  );
}
