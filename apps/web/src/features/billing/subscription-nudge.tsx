import { getTranslations } from "next-intl/server";
import { isFleetManager, subscriptionNudge, type Role } from "@mtm/domain";
import { fleetBillingView } from "@mtm/services";
import { Notice } from "@/components/ui/page";
import { TextLink } from "@/components/ui/text-link";
import { withHash } from "@/lib/routes";

/**
 * Quiet line on every authenticated page while writing is still open and the
 * trial or the paid period is inside its last week. Managers get the renewal
 * path; partners are told the days left without a dead end to billing.
 * The closed-writing banner takes over once access has lapsed.
 */
export async function SubscriptionNudgeBanner({
  fleetId,
  role,
}: {
  readonly fleetId: string;
  readonly role: Role;
}) {
  const billing = await fleetBillingView(fleetId);
  if (!billing) return null;
  const nudge = subscriptionNudge(billing, new Date());
  if (!nudge) return null;
  const t = await getTranslations("billing");
  const manager = isFleetManager(role);
  const line =
    nudge.kind === "trial"
      ? t("trialDaysLeft", { days: nudge.days })
      : t("renewalDaysLeft", { days: nudge.days });
  const href = nudge.kind === "renewal" ? withHash("/billing", "declare") : "/billing";
  const cta = nudge.kind === "renewal" ? t("renewNow") : t("open");
  return (
    <Notice tone="info" testId="subscription-nudge" className="mb-4">
      <span className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
        <span>{line}</span>
        {manager ? <TextLink href={href}>{cta}</TextLink> : null}
      </span>
    </Notice>
  );
}
