import { type PlatformSettingsModel, prisma } from "@mtm/database";
import { EMPTY_PLATFORM_PROFILE, type PlatformProfile, type VatRegime } from "@mtm/domain";
import { recordAuditEvent, snapshotFor, systemReason } from "../audit/events";
import { OPERATING_TERMS_CACHE_TTL_MS } from "../shared/terms";
import { asOperator } from "./operators";

/**
 * The platform's own coordinates: how fleets pay it, how they reach it, who
 * sells, and where it tells its operator about its events. One row, read by
 * every fleet's billing page and by the public pages; written by an operator
 * from the console, and nobody else (the database refuses anyone else too).
 *
 * Read through a soft cache like the operating terms: a save is seen at once
 * by the process that made it, and by the others within the same lifetime.
 */

const ROW = "current";

let cached: { readonly profile: PlatformProfile; readonly at: number } | null = null;
let clock = (): number => Date.now();

const VAT_REGIMES: readonly VatRegime[] = ["franchise", "export", "standard"];

function profileOf(row: PlatformSettingsModel): PlatformProfile {
  return {
    paymentMobileMoney: row.paymentMobileMoney,
    paymentIban: row.paymentIban,
    paymentAccountName: row.paymentAccountName,
    paymentInstructions: row.paymentInstructions,
    supportEmail: row.supportEmail,
    supportWhatsapp: row.supportWhatsapp,
    notifyEmail: row.notifyEmail,
    legalName: row.legalName,
    legalAddress: row.legalAddress,
    legalEmail: row.legalEmail,
    legalForm: row.legalForm,
    legalSiret: row.legalSiret,
    legalRcs: row.legalRcs,
    legalVatNumber: row.legalVatNumber,
    vatRegime: VAT_REGIMES.find((regime) => regime === row.vatRegime) ?? "export",
    vatRatePercent: row.vatRatePercent,
  };
}

/** The coordinates as every page reads them: empty fields where nothing was written. */
export async function platformProfile(): Promise<PlatformProfile> {
  if (cached && clock() - cached.at < OPERATING_TERMS_CACHE_TTL_MS) return cached.profile;
  const row = await prisma.platformSettings.findUnique({ where: { id: ROW } });
  const profile = row ? profileOf(row) : EMPTY_PLATFORM_PROFILE;
  cached = { profile, at: clock() };
  return profile;
}

/** For tests that rewrite the row between cases. */
export function resetPlatformProfileCache(): void {
  cached = null;
  clock = () => Date.now();
}

/**
 * Writes the coordinates an operator typed, whole, and files the change on
 * the platform's trail (no fleet) with the row as it stood before and after.
 */
export async function updatePlatformProfile(
  operatorId: string,
  input: PlatformProfile,
): Promise<PlatformProfile> {
  const saved = await asOperator(operatorId, async (tx) => {
    const before = await tx.platformSettings.findUniqueOrThrow({ where: { id: ROW } });
    const after = await tx.platformSettings.update({ where: { id: ROW }, data: { ...input } });
    await recordAuditEvent(tx, {
      fleetId: null,
      actorId: operatorId,
      action: "UPDATE",
      entityType: "PlatformSettings",
      entityId: ROW,
      lineageId: null,
      reason: systemReason("platformProfileChanged"),
      before: snapshotFor("PlatformSettings", before),
      after: snapshotFor("PlatformSettings", after),
    });
    return profileOf(after);
  });
  cached = { profile: saved, at: clock() };
  return saved;
}
