import { getTranslations } from "next-intl/server";
import { isFleetManager, type Role } from "@mtm/domain";
import { fleetSetupProgress, nextRequiredSetupStep } from "@mtm/services";
import { hrefWith } from "@/lib/routes";
import { SetupNextNotice } from "./setup-next-notice";

/**
 * The next fact the books still require, on every page but the two that
 * already say it, until it is recorded. Terms, a motorcycle in service, then
 * a driver. Nothing is stored: the checklist is the books.
 */
export async function SetupNextBanner({
  fleetId,
  userId,
  role,
}: {
  readonly fleetId: string;
  readonly userId: string;
  readonly role: Role;
}) {
  if (!isFleetManager(role)) return null;
  const step = nextRequiredSetupStep(await fleetSetupProgress(fleetId, userId));
  if (!step) return null;
  const t = await getTranslations("settings");
  const href =
    step === "operation"
      ? hrefWith("/settings/operation", { from: "setup" })
      : step === "motorcycle"
        ? hrefWith("/fleet/new", { from: "setup" })
        : hrefWith("/drivers/new", { from: "setup" });
  const line =
    step === "operation"
      ? t("setupShellOperation")
      : step === "motorcycle"
        ? t("setupShellMotorcycle")
        : t("setupShellDriver");
  return <SetupNextNotice line={line} href={href} doLabel={t("setupDo")} />;
}
