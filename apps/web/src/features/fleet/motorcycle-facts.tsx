import { getFormatter, getTranslations } from "next-intl/server";
import type { MotorcycleRecord } from "@mtm/services";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Fact, FactList } from "@/components/ui/stat";
import { Icon } from "@/components/ui/icon";
import { TextLink } from "@/components/ui/text-link";
import { Money } from "@/components/domain/money";
import { formatDay } from "@/lib/day";
import { accountName } from "@/lib/names";
import { performanceHref, profitabilityHref } from "@/lib/routes";
import { MotorcycleTermsHistory } from "./motorcycle-terms-history";

/**
 * What a motorcycle is worth and owes the fleet: its price, its daily target
 * and maintenance share, the days it was bought, entered and left service,
 * the manager's notes, the terms it was asked for before — and the ways to
 * the two reports about it.
 */
export async function MotorcycleFacts({
  motorcycle,
  canManage = false,
}: {
  motorcycle: MotorcycleRecord;
  /** Whether the terms' trails offer a revert. */
  canManage?: boolean;
}) {
  const t = await getTranslations();
  const format = await getFormatter();
  return (
    <Card data-testid="motorcycle-facts">
      <CardHeader title={t("common.details")} />
      <CardBody className="flex flex-col gap-5">
        <FactList>
          <Fact
            label={t("field.purchasePrice")}
            value={<Money amount={motorcycle.purchasePrice} />}
          />
          {motorcycle.contributedBy ? (
            <Fact
              label={t("field.contributedById")}
              value={accountName(motorcycle.contributedBy.name, t)}
            />
          ) : null}
          {motorcycle.recoveredBeforeBooks > 0 ? (
            <Fact
              label={t("field.recoveredBeforeBooks")}
              value={<Money amount={motorcycle.recoveredBeforeBooks} />}
            />
          ) : null}
          <Fact label={t("field.dailyTarget")} value={<Money amount={motorcycle.dailyTarget} />} />
          <Fact
            label={t("field.maintenanceShare")}
            value={<Money amount={motorcycle.maintenanceShare} />}
          />
          <Fact label={t("field.acquiredOn")} value={formatDay(format, motorcycle.acquiredOn)} />
          <Fact
            label={t("field.enteredServiceOn")}
            value={
              motorcycle.enteredServiceOn
                ? formatDay(format, motorcycle.enteredServiceOn)
                : t("motorcycle.notInService")
            }
          />
          {motorcycle.leftServiceOn ? (
            <Fact
              label={t("field.leftServiceOn")}
              value={formatDay(format, motorcycle.leftServiceOn)}
            />
          ) : null}
          {motorcycle.notes ? (
            <Fact
              label={t("field.notes")}
              value={<span className="whitespace-pre-wrap">{motorcycle.notes}</span>}
              tone="muted"
              className="sm:col-span-2"
            />
          ) : null}
        </FactList>
        <MotorcycleTermsHistory motorcycle={motorcycle} canManage={canManage} />
        <div className="flex flex-wrap gap-x-6 gap-y-1">
          <TextLink href={performanceHref(motorcycle.id)} standalone data-testid="performance-link">
            <Icon name="performance" size="1.05em" />
            {t("motorcycle.seePerformance")}
          </TextLink>
          <TextLink
            href={profitabilityHref(motorcycle.id)}
            standalone
            data-testid="profitability-link"
          >
            <Icon name="profitability" size="1.05em" />
            {t("motorcycle.seeProfitability")}
          </TextLink>
        </div>
      </CardBody>
    </Card>
  );
}
