import { getTranslations } from "next-intl/server";
import { isFleetManager, type Role } from "@mtm/domain";
import { fleetBillingView } from "@mtm/services";
import { Notice } from "@/components/ui/page";
import { TextLink } from "@/components/ui/text-link";

/**
 * Shown on every authenticated page when the fleet may no longer write.
 * Managers get the renewal path; partners are told to ask a manager — they
 * cannot declare a payment.
 */
export async function WriteBlockedBanner({
  fleetId,
  role,
}: {
  readonly fleetId: string;
  readonly role: Role;
}) {
  const billing = await fleetBillingView(fleetId);
  if (!billing || billing.mayWrite) return null;
  const t = await getTranslations("billing");
  const manager = isFleetManager(role);
  return (
    <Notice tone="warning" testId="billing-write-blocked" className="mb-4">
      <span className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
        <span>{manager ? t("blockedBanner") : t("blockedBannerPartner")}</span>
        {manager ? <TextLink href="/billing">{t("open")}</TextLink> : null}
      </span>
    </Notice>
  );
}
