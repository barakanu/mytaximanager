import { type Prisma, enterActor, enterFleet, isUniqueViolation, prisma } from "@mtm/database";
import {
  DEFAULT_FLEET_SETTINGS,
  FleetStatus,
  Role,
  TRIAL_DAYS,
  isKnownCurrency,
  signupOperationSeed,
  toStoredOperatingTerms,
  trialEndsAt,
} from "@mtm/domain";
import { invalidInput, tooManyRequests } from "@mtm/domain/errors";
import { hashSecret } from "@mtm/platform/security";
import { recordAuditEvent, snapshotFor, systemReason } from "../audit/events";
import { issueEmailVerification } from "./email-verification";
import { appOrigin, sendPlatformMail, tellOperator } from "../notifications/platform-mail";
import { setActor, setFleet } from "../shared/fleet-context";
import { assertPasswordMayBeStored } from "./password-policy";
import { normalisedIdentifiers, rethrowIdentifierConflict } from "./accounts/lookup";
import { assertActiveManager } from "./authorization";
import type { Actor } from "../shared/actor";
import { reserveRequestAttempt } from "./sign-in-limit";

/**
 * A fleet opened from the public site, or by someone who already has one.
 *
 * Either way the fleet starts a trial of `TRIAL_DAYS`, with the example
 * week, a daily target the manager changes in Settings, and the zone and the
 * currency the form asked (the two the books fix once money exists). The
 * person who opened it accepted the terms at that instant, and the operator
 * is told a fleet arrived.
 *
 * Signing up asks for an address: it is how a forgotten password comes back
 * and where the platform writes about payments. A person a manager adds
 * later may still have none.
 */

export interface FleetChoice {
  readonly fleetName: string;
  readonly timeZone: string;
  readonly currencyCode: string;
  readonly contactPhone?: string | null;
}

export type SignupInput = FleetChoice & {
  readonly name: string;
  readonly username?: string | null | undefined;
  readonly email: string;
  readonly password: string;
  readonly locale?: string;
  readonly clientAddress?: string | null;
};

function cleanChoice(input: FleetChoice): FleetChoice & { contactPhone: string | null } {
  const fleetName = input.fleetName.trim().slice(0, 120);
  if (!fleetName) {
    throw invalidInput("common.requiredField", "A fleet needs a name", { field: "fleetName" });
  }
  if (!isKnownCurrency(input.currencyCode)) {
    throw invalidInput("validation.currencyCodeFormat", "Unknown currency code");
  }
  const contactPhone = input.contactPhone?.trim().slice(0, 40) || null;
  return { ...input, fleetName, contactPhone };
}

/**
 * Writes a fleet, its terms, its settings and its first working week, inside
 * the caller's transaction, with the fleet's id already bound to it.
 */
async function openFleetBooks(
  tx: Prisma.TransactionClient,
  choice: FleetChoice & { contactPhone: string | null },
  now: Date,
  actorId: string | null,
): Promise<string> {
  const seed = signupOperationSeed({
    timeZone: choice.timeZone,
    currencyCode: choice.currencyCode,
  });
  const stored = toStoredOperatingTerms(seed);
  const settings = DEFAULT_FLEET_SETTINGS;
  // Id first, then the fleet GUC: INSERT … RETURNING needs fleets_select
  // (id = current_fleet()), and a brand-new row has no membership yet.
  const fleetId = crypto.randomUUID();
  await setFleet(tx, fleetId);
  const fleet = await tx.fleet.create({
    data: {
      id: fleetId,
      name: choice.fleetName,
      contactPhone: choice.contactPhone,
      termsAcceptedAt: now,
      status: FleetStatus.TRIAL,
      trialEndsAt: trialEndsAt(now),
    },
  });
  await recordAuditEvent(tx, {
    fleetId,
    actorId,
    action: "CREATE",
    entityType: "Fleet",
    entityId: fleetId,
    lineageId: fleetId,
    after: snapshotFor("Fleet", fleet),
  });
  await tx.operation.create({
    data: {
      fleetId,
      timeZone: stored.timeZone,
      currencyCode: stored.currencyCode,
      minorUnitExponent: stored.minorUnitExponent,
      defaultDailyTarget: stored.defaultDailyTarget,
      defaultMaintenanceShare: stored.defaultMaintenanceShare,
      foreignCurrencyCode: stored.foreignCurrencyCode,
      foreignMinorUnitExponent: stored.foreignMinorUnitExponent,
      pegScaled: stored.pegScaled,
      activityStartsOn: now,
    },
  });
  await tx.fleetSettings.create({
    data: {
      fleetId,
      ...settings,
      expectedPaperKinds: [...settings.expectedPaperKinds],
      expectedDriverPaperKinds: [...settings.expectedDriverPaperKinds],
    },
  });
  // First working week: DUE on seed working days, DRIVER elsewhere.
  const due = new Set(seed.workingDays);
  const kind = (weekday: number) => (due.has(weekday as never) ? "DUE" : "DRIVER");
  await tx.workingWeek.create({
    data: {
      fleetId,
      startsOn: now,
      monday: kind(1),
      tuesday: kind(2),
      wednesday: kind(3),
      thursday: kind(4),
      friday: kind(5),
      saturday: kind(6),
      sunday: kind(0),
    },
  });
  return fleetId;
}

/** A fleet's reference collided with another's: one try more draws another. */
async function withFreshReference<T>(open: () => Promise<T>): Promise<T> {
  try {
    return await open();
  } catch (error) {
    if (!isUniqueViolation(error, "reference")) throw error;
    return open();
  }
}

async function announce(
  fleetId: string,
  fleetName: string,
  person: { name: string; email: string | null; locale: string },
  contactPhone: string | null,
): Promise<void> {
  const fleet = await prisma.fleet.findUnique({
    where: { id: fleetId },
    select: { reference: true },
  });
  await Promise.all([
    sendPlatformMail("welcome", person.email, person.locale, {
      name: person.name,
      fleet: fleetName,
      days: TRIAL_DAYS,
      app: appOrigin(),
    }),
    tellOperator("operatorSignup", {
      fleet: fleetName,
      reference: fleet?.reference ?? "—",
      name: person.name,
      email: person.email ?? "—",
      phone: contactPhone ?? "—",
    }),
  ]);
}

/**
 * Opens a person, a fleet on trial, and the manager membership that joins
 * them. The first manager's password is their own choice, not a temporary one.
 */
export async function signupFleet(
  input: SignupInput,
  now: Date = new Date(),
): Promise<{ userId: string; fleetId: string }> {
  if (!input.email?.trim()) {
    throw invalidInput("validation.emailRequired", "Signing up needs an email address", {
      field: "email",
    });
  }
  const { username, email } = normalisedIdentifiers(input);
  const choice = cleanChoice(input);
  const name = input.name.trim().slice(0, 120);
  if (!name) throw invalidInput("common.requiredField", "A name is required", { field: "name" });
  const verdict = await reserveRequestAttempt("signup", null, input.clientAddress ?? null, now);
  if (!verdict.allowed) {
    throw tooManyRequests("marketing.signupThrottled", "Too many fleets opened from here", {
      minutes: verdict.retryAfterMinutes,
    });
  }
  await assertPasswordMayBeStored(input.password, [input.username, input.email]);
  const passwordHash = await hashSecret(input.password);
  const locale = input.locale ?? DEFAULT_FLEET_SETTINGS.defaultLocale;

  try {
    const opened = await withFreshReference(() =>
      prisma.$transaction(async (tx) => {
        const fleetId = await openFleetBooks(tx, choice, now, null);
        const user = await tx.user.create({
          data: {
            name,
            username,
            email,
            passwordHash,
            locale,
            mustChangePassword: false,
            // The person who opens the fleet owns its capital as well as its
            // books: they can record an opening contribution without inviting
            // themselves as a partner first.
            memberships: { create: { fleetId, role: Role.MANAGER_PARTNER } },
          },
          select: { id: true },
        });
        return { userId: user.id, fleetId };
      }),
    );
    // Outside the transaction: Prisma may nest the callback in its own async
    // store, so an enterFleet inside it does not outlive the commit.
    enterFleet(opened.fleetId);
    enterActor(opened.userId);
    await announce(opened.fleetId, choice.fleetName, { name, email, locale }, choice.contactPhone);
    if (email) {
      await issueEmailVerification({ id: opened.userId, email, locale, name });
    }
    return opened;
  } catch (error) {
    rethrowIdentifierConflict(error);
  }
}

/**
 * Opens another fleet for someone who already runs one: a second business,
 * books of its own, a trial of its own, and them as its managing partner.
 * Only a manager may: a partner who wants books of their own signs up.
 */
export async function openAnotherFleet(
  actor: Actor,
  input: FleetChoice,
  now: Date = new Date(),
): Promise<{ fleetId: string }> {
  await assertActiveManager(prisma, actor);
  const choice = cleanChoice(input);
  const person = await prisma.user.findUniqueOrThrow({
    where: { id: actor.id },
    select: { name: true, email: true, locale: true },
  });
  const fleetId = await withFreshReference(() =>
    prisma.$transaction(async (tx) => {
      const opened = await openFleetBooks(tx, choice, now, actor.id);
      await setActor(tx, actor.id);
      await tx.membership.create({
        data: { fleetId: opened, userId: actor.id, role: Role.MANAGER_PARTNER },
      });
      return opened;
    }),
  );
  await announce(fleetId, choice.fleetName, person, choice.contactPhone);
  return { fleetId };
}

/** The fleet as its managers name it: the name, the reference, the contact telephone. */
export async function fleetProfile(actor: Actor): Promise<{
  readonly name: string;
  readonly reference: string;
  readonly contactPhone: string | null;
  readonly billingAddress: string | null;
}> {
  return prisma.fleet.findUniqueOrThrow({
    where: { id: actor.fleetId },
    select: { name: true, reference: true, contactPhone: true, billingAddress: true },
  });
}

/** Renames the fleet, or changes where the platform reaches or bills it. */
export async function updateFleetProfile(
  actor: Actor,
  input: {
    readonly name: string;
    readonly contactPhone?: string | null;
    readonly billingAddress?: string | null;
  },
): Promise<void> {
  await assertActiveManager(prisma, actor);
  const name = input.name.trim().slice(0, 120);
  if (!name) throw invalidInput("common.requiredField", "A fleet needs a name", { field: "name" });
  const contactPhone = input.contactPhone?.trim().slice(0, 40) || null;
  const billingAddress = input.billingAddress?.trim().slice(0, 500) || null;
  await prisma.$transaction(async (tx) => {
    await assertActiveManager(tx, actor);
    const before = await tx.fleet.findUniqueOrThrow({ where: { id: actor.fleetId } });
    if (
      before.name === name &&
      before.contactPhone === contactPhone &&
      before.billingAddress === billingAddress
    ) {
      return;
    }
    const after = await tx.fleet.update({
      where: { id: actor.fleetId },
      data: { name, contactPhone, billingAddress },
    });
    await recordAuditEvent(tx, {
      actorId: actor.id,
      action: "UPDATE",
      entityType: "Fleet",
      entityId: actor.fleetId,
      lineageId: actor.fleetId,
      reason: systemReason("fleetProfileChanged"),
      before: snapshotFor("Fleet", before),
      after: snapshotFor("Fleet", after),
    });
  });
}
