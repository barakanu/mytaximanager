/**
 * The placeholder accounts and the first week, written as the application
 * role. Shared by `prisma/seed.ts` and the fixture reset, so a second spelling
 * of the upsert cannot leave a password behind.
 */

import { OPERATION, withSeedWorkingDays } from "@mtm/domain";
import { hashSecret } from "@mtm/platform/security";
import { createPrismaClient } from "../src/client";
import { LEGACY_FLEET_ID } from "../src/fleets";
import { enterFleet } from "../src/fleet-session";
import { executeAsOwner } from "../src/owner/execute";
import { upsertOperatingTerms } from "../src/owner/terms";
import { SEED_ACCOUNTS, SEED_PLATFORM_OPERATOR } from "./accounts";

/** The language the placeholder accounts read; the catalogue's configured default. */
const SEED_LOCALE = "fr";

export async function seedPlaceholders(options: {
  applicationUrl: string;
  ownerUrl: string;
  password: string;
  workingDays?: string;
}): Promise<void> {
  const { prisma, close } = createPrismaClient(options.applicationUrl);
  // Membership inserts are checked against the session fleet.
  enterFleet(LEGACY_FLEET_ID);
  try {
    await upsertOperatingTerms(
      options.ownerUrl,
      withSeedWorkingDays(OPERATION, options.workingDays),
    );
    for (const account of SEED_ACCOUNTS) {
      await prisma.user.upsert({
        where: { username: account.username },
        create: {
          username: account.username,
          email: account.email,
          name: account.name,
          locale: SEED_LOCALE,
          passwordHash: await hashSecret(options.password),
          isActive: true,
          memberships: {
            create: {
              fleetId: LEGACY_FLEET_ID,
              role: account.role,
              isActive: true,
            },
          },
        },
        update: {},
      });
    }
    // Written as the owner: the application role reads who runs the platform
    // and never writes it.
    await executeAsOwner(
      options.ownerUrl,
      `INSERT INTO platform_operators ("userId")
       SELECT id FROM users WHERE username = '${SEED_PLATFORM_OPERATOR}'
       ON CONFLICT ("userId") DO NOTHING`,
    );
  } finally {
    await close();
  }
}
