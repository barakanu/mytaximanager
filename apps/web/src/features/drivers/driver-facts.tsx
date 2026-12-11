import { getFormatter, getTranslations } from "next-intl/server";
import type { DriverSummary } from "@mtm/services";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Fact, FactList } from "@/components/ui/stat";
import { Icon } from "@/components/ui/icon";
import { textLinkClass } from "@/components/ui/text-link";
import { formatDay } from "@/lib/day";
import { whatsappChatHref, whatsappDigits } from "@/lib/whatsapp";

/**
 * Who a driver is: the telephone number and the notes for the manager alone,
 * the licence and the days they joined and left for everyone. An anonymised
 * record says it is closed.
 */
export async function DriverFacts({
  driver,
  canSeePrivate,
}: {
  driver: DriverSummary;
  /** The manager: the telephone number and the notes are theirs alone. */
  canSeePrivate: boolean;
}) {
  const t = await getTranslations();
  const format = await getFormatter();
  const digits = driver.phone ? whatsappDigits(driver.phone) : "";
  return (
    <Card data-testid="driver-facts">
      <CardHeader title={t("common.details")} />
      <CardBody className="flex flex-col gap-4">
        <FactList>
          {canSeePrivate && driver.phone ? (
            <Fact
              label={t("driver.phone")}
              value={
                <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <a
                    href={`tel:${driver.phone.replace(/[^\d+]/g, "")}`}
                    className={textLinkClass({ standalone: true })}
                    data-testid="driver-phone"
                  >
                    <Icon name="phone" size="1.05em" />
                    <span className="tabular-nums">{driver.phone}</span>
                  </a>
                  {digits ? (
                    <a
                      href={whatsappChatHref(driver.phone)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={textLinkClass({ standalone: true })}
                      data-testid="driver-whatsapp"
                    >
                      {t("driver.shareWhatsapp")}
                    </a>
                  ) : null}
                </span>
              }
            />
          ) : null}
          <Fact label={t("field.joinedOn")} value={formatDay(format, driver.joinedOn)} />
          {driver.leftOn ? (
            <Fact label={t("field.leftOn")} value={formatDay(format, driver.leftOn)} />
          ) : null}
          {canSeePrivate && driver.notes ? (
            <Fact
              label={t("field.notes")}
              value={<span className="whitespace-pre-wrap">{driver.notes}</span>}
              tone="muted"
              className="sm:col-span-2"
            />
          ) : null}
        </FactList>
        {driver.anonymizedAt !== null ? (
          <p className="text-ink-faint text-xs">{t("driver.anonymizedLocked")}</p>
        ) : null}
      </CardBody>
    </Card>
  );
}
