import { useFormatter, useTranslations } from "next-intl";
import { type BusinessDay, type PaperStatus, dayCount } from "@mtm/domain";
import { enumLabel } from "@mtm/platform/i18n";
import { Badge } from "@/components/ui/badge";
import type { BadgeTone } from "@/lib/quality";
import type { IconName } from "@/components/ui/icon";
import { formatDay } from "@/lib/day";

/**
 * Whether a paper still covers its motorcycle, as one badge.
 *
 * The same badge on the papers screen, the motorcycle's card and the fleet's
 * alerts, so the three cannot disagree about whether a motorcycle is insured.
 * Colour is never the whole message: each tone carries an icon and, with
 * `detailed`, the date the claim rests on — "Valide jusqu'au 12/03/27" is
 * something a manager can check against the certificate in the glovebox;
 * "Valide" is not.
 *
 * No `"use client"`: the hooks work in a Server Component.
 */

const TONES: Record<PaperStatus, { tone: BadgeTone; icon: IconName }> = {
  VALID: { tone: "positive", icon: "check" },
  EXPIRING: { tone: "warning", icon: "alert" },
  EXPIRED: { tone: "critical", icon: "alert" },
  UNKNOWN: { tone: "neutral", icon: "info" },
};

export function PaperStatusBadge({
  status,
  expiresOn,
  today,
  detailed = false,
}: {
  status: PaperStatus;
  expiresOn: BusinessDay | null;
  today: BusinessDay;
  /** Say when, not only whether. */
  detailed?: boolean;
}) {
  const t = useTranslations();
  const { tone, icon } = TONES[status];
  return (
    <Badge tone={tone} icon={icon} testId="paper-status" data-status={status}>
      {detailed && expiresOn ? (
        <ExpiryText status={status} expiresOn={expiresOn} today={today} />
      ) : (
        enumLabel(t, "paperStatus", status)
      )}
    </Badge>
  );
}

/**
 * The sentence a term reads as today: valid until, expiring in, expired since.
 * With no term there is nothing to say about when, only that nobody knows.
 */
export function ExpiryText({
  status,
  expiresOn,
  today,
}: {
  status: PaperStatus;
  expiresOn: BusinessDay | null;
  today: BusinessDay;
}) {
  const t = useTranslations("paper");
  const format = useFormatter();
  if (expiresOn === null) return <>{t("noExpiry")}</>;
  const date = formatDay(format, expiresOn);
  if (status === "EXPIRED") return <>{t("expiredSince", { date })}</>;
  if (status === "EXPIRING") return <>{t("expiresIn", { count: dayCount(today, expiresOn) })}</>;
  return <>{t("validUntil", { date })}</>;
}
