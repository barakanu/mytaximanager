import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Mock, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_FLEET_SETTINGS } from "@mtm/domain";
import { conflict } from "@mtm/domain/errors";
import type * as services from "@mtm/services";
import type { SignedInUser } from "@/lib/session";
import { signedIn } from "@/test/accounts";

/**
 * Who may call every server action, proven.
 *
 * One row per exported action: who may call it, a submission its schema
 * accepts, and the service writer it ends in. Each row is run under five
 * sessions — none, one that still owes a password, a partner, a manager, a
 * managing partner — and each must end as the row says: refused with the
 * session's own answer, or in its writer with the signed-in account as the
 * actor, and never refused for its input (the submission is valid, so a
 * refusal would mean the guard was never reached).
 *
 * The session is the real one (`lib/session.ts`) over a fake cookie jar; the
 * services are fakes, but for `describeFailure`, and the web's guard is what
 * is under test. The services refuse the wrong role again themselves, and
 * their own tables prove it (`packages/services/tests/*\/authorization.test.ts`).
 *
 * The same rows then prove the one error path (`failure` over the services'
 * `describeFailure`): a writer's refusal reaches the form as its own key and
 * arguments, and anything else as the generic key, logged once by name.
 *
 * A new action with no row, or a new action file this test does not import,
 * fails the first two tests.
 */

const { jar, WRITERS } = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  // Every function of `@mtm/services` the actions and the helpers they call reach.
  WRITERS: [
    "acceptInvitation",
    "acceptInvitationWithNewAccount",
    "anonymizeDriver",
    "closeAccountAccess",
    "completePasswordReset",
    "confirmPayment",
    "markAccountNoticeRead",
    "markAllAccountNoticesRead",
    "createInvitation",
    "declarePayment",
    "withdrawDeclaredPayment",
    "extendTrial",
    "grantOperator",
    "isPlatformOperator",
    "openAnotherFleet",
    "recordPayment",
    "rejectPayment",
    "reopenFleet",
    "requestPasswordReset",
    "resetAccountPasswordAsOperator",
    "revokeInvitation",
    "revokeOperator",
    "sendAccountResetLink",
    "sendOwnEmailVerification",
    "sendOperatorTestMail",
    "submitProductFeedback",
    "suspendFleet",
    "unblockAccountSignIn",
    "updateFleetProfile",
    "updatePlatformProfile",
    "voidPayment",
    "changePassword",
    "clearPin",
    "closeAllSessions",
    "closePeriod",
    "closeSession",
    "completeTask",
    "confirmPassword",
    "correctCashCount",
    "correctContribution",
    "correctMotorcycleSale",
    "correctPayout",
    "correctStandDown",
    "correctSuspension",
    "createAccount",
    "createLogEntry",
    "createTask",
    "currentBusinessDay",
    "deactivateAccount",
    "declareStandDown",
    "declareSuspension",
    "endAssignment",
    "endSuspension",
    "eraseAccountPersonalData",
    "eventAsksForPasswordToRevert",
    "fleetSettings",
    "forgetDevice",
    "forgetTrustedDeviceById",
    "grantMembership",
    "isRecentlyReauthenticated",
    "listTrustedDevices",
    "openMfaPending",
    "openSession",
    "operatingTerms",
    "accountNeedsMfaEnrollment",
    "mfaStepAfterPassword",
    "reactivateAccount",
    "recordAdjustment",
    "recordCashCount",
    "recordContribution",
    "recordMotorcycleSale",
    "recordPayout",
    "removeTotpCredential",
    "removeWebAuthnCredential",
    "reopenTask",
    "replaceDriver",
    "resetAccountPassword",
    "resolveSession",
    "returnToService",
    "revertChange",
    "revokeDeviceSession",
    "saveDriverPaper",
    "savePaper",
    "setLocalePreference",
    "setPin",
    "setWeeklyDigest",
    "setWorkingWeek",
    "signInWithPassword",
    "signupFleet",
    "switchSessionFleet",
    "unlockWithPin",
    "updateAccountProfile",
    "updateActivityStart",
    "updateDebtDetails",
    "updateExpenseDetails",
    "updateFleetSettings",
    "updateLogEntry",
    "updateOperatingDefaults",
    "updateOperatingStructure",
    "updateTask",
    "upsertDriver",
    "upsertMotorcycle",
    "voidCashCount",
    "voidContribution",
    "voidDebt",
    "voidExpense",
    "voidLedgerGroup",
    "voidMotorcycleSale",
    "voidPayout",
    "voidRepayment",
    "voidRevenue",
    "voidStandDown",
    "voidSuspension",
    "writeOffAdvance",
  ] as const,
}));

vi.mock("react", () => ({ cache: <T>(fn: T) => fn }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => {
  // `__Host-` or not depends on how the environment reads COOKIE_SECURE; the
  // jar does not care which.
  const bare = (name: string) => name.replace(/^__Host-/, "");
  return {
    cookies: async () => ({
      get: (name: string) => {
        const value = jar.get(bare(name));
        return value === undefined ? undefined : { name, value };
      },
      set: (name: string, value: string) => void jar.set(bare(name), value),
      delete: (entry: string | { name: string }) =>
        void jar.delete(bare(typeof entry === "string" ? entry : entry.name)),
    }),
    headers: async () => new Headers({ "user-agent": "vitest" }),
  };
});
vi.mock("@mtm/services", async (importOriginal) => ({
  describeFailure: (await importOriginal<typeof services>()).describeFailure,
  ...Object.fromEntries(WRITERS.map((name) => [name, vi.fn()])),
}));

const fakes = (await import("@mtm/services")) as unknown as Record<
  (typeof WRITERS)[number],
  Mock<(...args: unknown[]) => unknown>
>;

const MODULES = {
  account: await import("./account"),
  accounts: await import("./accounts"),
  activity: await import("./activity"),
  auth: await import("./auth"),
  billing: await import("./billing"),
  capital: await import("./capital"),
  "cash-counts": await import("./cash-counts"),
  debts: await import("./debts"),
  declarations: await import("./declarations"),
  drivers: await import("./drivers"),
  "email-verification": await import("./email-verification"),
  expenses: await import("./expenses"),
  feedback: await import("./feedback"),
  "fleet-profile": await import("./fleet-profile"),
  fleet: await import("./fleet"),
  invitations: await import("./invitations"),
  ledger: await import("./ledger"),
  logbook: await import("./logbook"),
  notices: await import("./notices"),
  operation: await import("./operation"),
  platform: await import("./platform"),
  recovery: await import("./recovery"),
  revenues: await import("./revenues"),
  security: await import("./security"),
  setup: await import("./setup"),
  signup: await import("./signup"),
  support: await import("./support"),
  tasks: await import("./tasks"),
};

type Action = (previous: object, formData: FormData) => Promise<unknown>;
const ACTIONS: Record<string, Action> = Object.assign(
  {},
  ...Object.values(MODULES).map((module) => module as unknown as Record<string, Action>),
);

// ------------------------------------------------------------------- The table

const ID = "55555555-5555-4555-8555-555555555555";
const OTHER = "66666666-6666-4666-8666-666666666666";
const MUTATION = "77777777-7777-4777-8777-777777777777";
const DAY = "2026-09-20";

interface Row {
  /**
   * - `anyone`: signing in, unlocking, forgetting a device from the unlock
   *   screen, signing out — nobody need be signed in.
   * - `owes a password`: choosing one's own in place of a temporary one.
   * - `signed in`: any account, a partner included.
   * - `manager`: a manager or a managing partner.
   * - `operator`: an account that runs the platform, whatever its role.
   */
  readonly who: "anyone" | "owes a password" | "signed in" | "manager" | "operator";
  /** A submission the action's schema accepts. */
  readonly form?: Readonly<Record<string, string>>;
  /**
   * The service writer the action ends in. Omit when the action only sets a
   * cookie and redirects (`redirectsTo`).
   */
  readonly writes?: (typeof WRITERS)[number];
  /** Cookie-only actions redirect here when the session is allowed. */
  readonly redirectsTo?: string;
  /** Reached only when a session is there to act on (signing out). */
  readonly needsSession?: true;
  /** An empty submission is a valid one: a box left unticked. */
  readonly emptyIsValid?: true;
  /** Writer takes a session token, not an Actor. */
  readonly bindsSession?: true;
  /** Writer takes the person's id, not an Actor: the console's acts, a link joined. */
  readonly byId?: true;
}

const contribution = { clientMutationId: MUTATION, date: DAY, partnerId: ID, amount: "50000" };
const payout = { ...contribution, account: "CASH" };
const sale = {
  clientMutationId: MUTATION,
  motorcycleId: ID,
  date: DAY,
  amount: "300000",
  account: "CASH",
};
const motorcycle = { number: "7", make: "Honda", acquiredOn: DAY, purchasePrice: "500000" };
const paper = { motorcycleId: ID, kind: "INSURANCE" };
const driverPaper = { driverId: ID, kind: "LICENCE" };
const driver = { name: "Rosalind Franklin", joinedOn: DAY };
const note = { day: DAY, kind: "INCIDENT", text: "A flat tyre on the bridge." };
const task = { title: "Renew the insurance", recurrence: "NONE" };
const voiding = { id: ID, reason: "entered twice" };
const correcting = { id: ID, changeReason: "wrong figure" };
const newPassword = { next: "a new passphrase", confirmation: "a new passphrase" };
const payment = {
  method: "MOBILE_MONEY",
  amount: "5000",
  months: "1",
  paidOn: DAY,
  payerReference: "TX-1",
};
/** A link's token, as long as the opaque tokens the services mint. */
const LINK = "t".repeat(43);

const ROWS: Readonly<Record<string, Row>> = {
  // auth
  signIn: {
    who: "anyone",
    form: { identifier: "lovelace", password: "correct horse" },
    writes: "signInWithPassword",
  },
  signup: {
    who: "anyone",
    form: {
      fleetName: "Ada's cabs",
      name: "Ada Lovelace",
      username: "ada",
      email: "ada@example.test",
      password: "correct horse battery",
      timeZone: "UTC",
      currencyCode: "XOF",
      acceptTerms: "1",
    },
    writes: "signupFleet",
  },
  askPasswordReset: { who: "anyone", form: { identifier: "ada" }, writes: "requestPasswordReset" },
  chooseNewPassword: {
    who: "anyone",
    form: { token: LINK, password: "a new passphrase" },
    writes: "completePasswordReset",
  },
  joinWithNewAccount: {
    who: "anyone",
    form: { token: LINK, name: "Grace Hopper", username: "grace", password: "a new passphrase" },
    writes: "acceptInvitationWithNewAccount",
  },
  joinWithInvitation: {
    who: "signed in",
    form: { token: LINK },
    writes: "acceptInvitation",
    byId: true,
  },
  // the fleet and its subscription
  saveFleetProfile: {
    who: "manager",
    form: { name: "Ada's cabs", contactPhone: "+000 1" },
    writes: "updateFleetProfile",
  },
  openFleet: {
    who: "manager",
    form: { fleetName: "Second cabs", timeZone: "UTC", currencyCode: "XOF" },
    writes: "openAnotherFleet",
  },
  declareSubscriptionPayment: { who: "manager", form: payment, writes: "declarePayment" },
  withdrawSubscriptionPayment: {
    who: "manager",
    form: { id: ID },
    writes: "withdrawDeclaredPayment",
  },
  createFleetInvitation: { who: "manager", form: { role: "PARTNER" }, writes: "createInvitation" },
  revokeFleetInvitation: { who: "manager", form: { id: ID }, writes: "revokeInvitation" },
  // the platform's console
  recordFleetPayment: {
    who: "operator",
    form: { ...payment, fleetId: ID, plan: "ESSENTIAL" },
    writes: "recordPayment",
    byId: true,
  },
  confirmFleetPayment: {
    who: "operator",
    form: { ...payment, fleetId: ID, paymentId: OTHER, plan: "ESSENTIAL" },
    writes: "confirmPayment",
    byId: true,
  },
  rejectFleetPayment: {
    who: "operator",
    form: { fleetId: ID, paymentId: OTHER, note: "no such transfer" },
    writes: "rejectPayment",
    byId: true,
  },
  voidFleetPayment: {
    who: "operator",
    form: { fleetId: ID, paymentId: OTHER, note: "counted twice" },
    writes: "voidPayment",
    byId: true,
  },
  extendFleetTrial: {
    who: "operator",
    form: { fleetId: ID, days: "14" },
    writes: "extendTrial",
    byId: true,
  },
  suspendPlatformFleet: {
    who: "operator",
    form: { fleetId: ID },
    writes: "suspendFleet",
    byId: true,
  },
  reopenPlatformFleet: {
    who: "operator",
    form: { fleetId: ID },
    writes: "reopenFleet",
    byId: true,
  },
  sendResetLinkAsOperator: {
    who: "operator",
    form: { accountId: OTHER, reason: "asked by telephone" },
    writes: "sendAccountResetLink",
    byId: true,
  },
  issueTemporaryPasswordAsOperator: {
    who: "operator",
    form: { accountId: OTHER, reason: "no address on the account" },
    writes: "resetAccountPasswordAsOperator",
    byId: true,
  },
  unblockSignInAsOperator: {
    who: "operator",
    form: { accountId: OTHER, reason: "the holder mistyped" },
    writes: "unblockAccountSignIn",
    byId: true,
  },
  closeAccessAsOperator: {
    who: "operator",
    form: { accountId: OTHER, reason: "telephone stolen", factors: "on" },
    writes: "closeAccountAccess",
    byId: true,
  },
  revokeOperatorAsOperator: {
    who: "operator",
    form: { accountId: OTHER, reason: "left the company" },
    writes: "revokeOperator",
    byId: true,
  },
  grantOperatorAsOperator: {
    who: "operator",
    form: { identifier: "second@example.test", reason: "a second pair of hands" },
    writes: "grantOperator",
    byId: true,
  },
  sendTestMailAsOperator: {
    who: "operator",
    writes: "sendOperatorTestMail",
    byId: true,
    emptyIsValid: true,
  },
  savePlatformProfile: {
    who: "operator",
    form: { vatRegime: "export", vatRatePercent: "20" },
    writes: "updatePlatformProfile",
    byId: true,
  },
  dismissSetup: { who: "signed in", redirectsTo: "/settings" },
  resendEmailVerification: {
    who: "signed in",
    writes: "sendOwnEmailVerification",
    emptyIsValid: true,
  },
  sendProductFeedback: {
    who: "manager",
    form: { body: "The day page could say when the queue is empty." },
    writes: "submitProductFeedback",
  },
  markNoticeRead: {
    who: "signed in",
    form: { id: ID },
    writes: "markAccountNoticeRead",
  },
  markNoticesRead: {
    who: "signed in",
    writes: "markAllAccountNoticesRead",
    emptyIsValid: true,
  },
  unlock: { who: "anyone", form: { pin: "2468" }, writes: "unlockWithPin" },
  forgetDeviceFromSignIn: { who: "anyone", writes: "forgetDevice" },
  signOut: { who: "anyone", writes: "closeSession", needsSession: true },
  chooseOwnPassword: {
    who: "owes a password",
    form: { current: "temporary-1234", ...newPassword },
    writes: "changePassword",
  },
  // account and security: one's own
  updateLocale: { who: "signed in", form: { locale: "en" }, writes: "setLocalePreference" },
  switchFleet: {
    who: "signed in",
    form: { fleetId: ID },
    writes: "switchSessionFleet",
    bindsSession: true,
  },
  updateWeeklyDigest: {
    who: "signed in",
    form: { digestOptOut: "on" },
    writes: "setWeeklyDigest",
    emptyIsValid: true,
  },
  updatePassword: {
    who: "signed in",
    form: { current: "the old passphrase", ...newPassword },
    writes: "changePassword",
  },
  setUnlockCode: {
    who: "signed in",
    form: { pin: "2468", confirmation: "2468" },
    writes: "setPin",
  },
  removeUnlockCode: { who: "signed in", writes: "clearPin" },
  forgetTrustedDevice: { who: "signed in", writes: "forgetDevice" },
  forgetListedTrustedDevice: {
    who: "signed in",
    form: { id: ID },
    writes: "forgetTrustedDeviceById",
  },
  signOutEverywhere: { who: "signed in", writes: "closeAllSessions" },
  revokeSession: { who: "signed in", form: { id: ID }, writes: "revokeDeviceSession" },
  removePasskey: {
    who: "signed in",
    form: { id: ID },
    writes: "removeWebAuthnCredential",
  },
  removeTotp: {
    who: "signed in",
    writes: "removeTotpCredential",
  },
  updateOwnProfile: {
    who: "signed in",
    form: { name: "A. Lovelace", username: "ada", reason: "a shorter name" },
    writes: "updateAccountProfile",
  },
  updateOwnRole: {
    who: "manager",
    form: { role: "MANAGER_PARTNER", reason: "now also a partner" },
    writes: "updateAccountProfile",
  },
  // accounts: the others a manager keeps
  openAccount: {
    who: "manager",
    form: {
      name: "Katherine Johnson",
      role: "PARTNER",
      username: "johnson",
      password: "a long first one",
    },
    writes: "createAccount",
  },
  grantFleetMembership: {
    who: "manager",
    form: { identifier: "johnson", role: "PARTNER" },
    writes: "grantMembership",
  },
  restoreAccount: { who: "manager", form: { id: OTHER }, writes: "reactivateAccount" },
  deactivateManagedAccount: { who: "manager", form: { id: OTHER }, writes: "deactivateAccount" },
  resetManagedAccountPassword: {
    who: "manager",
    form: { id: OTHER },
    writes: "resetAccountPassword",
  },
  eraseManagedAccountPersonalData: {
    who: "manager",
    form: { id: OTHER, acknowledged: "on" },
    writes: "eraseAccountPersonalData",
  },
  updateManagedProfile: {
    who: "manager",
    form: { id: OTHER, name: "K. Johnson", username: "johnson", role: "PARTNER", reason: "typo" },
    writes: "updateAccountProfile",
  },
  // capital: a partner records and corrects their own contribution
  createContribution: { who: "signed in", form: contribution, writes: "recordContribution" },
  correctContributionEntry: {
    who: "signed in",
    form: { ...contribution, ...correcting },
    writes: "correctContribution",
  },
  voidContributionEntry: { who: "signed in", form: voiding, writes: "voidContribution" },
  createPayout: { who: "manager", form: payout, writes: "recordPayout" },
  correctPayoutEntry: {
    who: "manager",
    form: { ...payout, ...correcting },
    writes: "correctPayout",
  },
  voidPayoutEntry: { who: "manager", form: voiding, writes: "voidPayout" },
  // debts, expenses, takings
  completeDebtDetails: {
    who: "manager",
    form: { id: ID, description: "Tyres on credit", reason: "details at last" },
    writes: "updateDebtDetails",
  },
  writeOffDebtEntry: {
    who: "manager",
    form: { id: ID, reason: "left for good" },
    writes: "writeOffAdvance",
  },
  voidDebtEntry: { who: "manager", form: voiding, writes: "voidDebt" },
  voidRepaymentEntry: { who: "manager", form: voiding, writes: "voidRepayment" },
  completeExpenseDetails: {
    who: "manager",
    form: { id: ID, description: "Brake pads", reason: "details at last" },
    writes: "updateExpenseDetails",
  },
  voidExpenseEntry: { who: "manager", form: voiding, writes: "voidExpense" },
  voidRevenueEntry: { who: "manager", form: voiding, writes: "voidRevenue" },
  // ledger
  createAdjustment: {
    who: "manager",
    form: {
      clientMutationId: MUTATION,
      date: DAY,
      account: "CASH",
      direction: "OUT",
      amount: "1200",
      reason: "coins missing",
    },
    writes: "recordAdjustment",
  },
  voidLedgerGroupEntry: { who: "manager", form: voiding, writes: "voidLedgerGroup" },
  createCashCount: {
    who: "manager",
    form: {
      clientMutationId: MUTATION,
      date: DAY,
      account: "CASH",
      counted: "4000",
      note: "a note short",
    },
    writes: "recordCashCount",
  },
  correctCashCountEntry: {
    who: "manager",
    form: {
      clientMutationId: MUTATION,
      date: DAY,
      account: "CASH",
      counted: "4000",
      note: "a note short",
      id: ID,
      changeReason: "recounted",
    },
    writes: "correctCashCount",
  },
  voidCashCountEntry: { who: "manager", form: voiding, writes: "voidCashCount" },
  revertChangeEntry: {
    who: "manager",
    form: { auditEventId: ID, reason: "undo a mistake" },
    writes: "revertChange",
  },
  // fleet
  addMotorcycle: { who: "manager", form: motorcycle, writes: "upsertMotorcycle" },
  correctMotorcycle: {
    who: "manager",
    form: { ...motorcycle, id: ID, reason: "plate misread" },
    writes: "upsertMotorcycle",
  },
  addDriverPaper: { who: "manager", form: driverPaper, writes: "saveDriverPaper" },
  correctDriverPaper: {
    who: "manager",
    form: { ...driverPaper, id: ID, reason: "renewed" },
    writes: "saveDriverPaper",
  },
  addPaper: { who: "manager", form: paper, writes: "savePaper" },
  correctPaper: {
    who: "manager",
    form: { ...paper, id: ID, reason: "renewed" },
    writes: "savePaper",
  },
  replaceDriver: {
    who: "manager",
    form: { motorcycleId: ID, driverId: OTHER, startsOn: DAY, reason: "handover" },
    writes: "replaceDriver",
  },
  createMotorcycleSale: { who: "manager", form: sale, writes: "recordMotorcycleSale" },
  correctMotorcycleSaleEntry: {
    who: "manager",
    form: { ...sale, ...correcting },
    writes: "correctMotorcycleSale",
  },
  voidMotorcycleSaleEntry: { who: "manager", form: voiding, writes: "voidMotorcycleSale" },
  // drivers
  addDriver: { who: "manager", form: driver, writes: "upsertDriver" },
  correctDriver: {
    who: "manager",
    form: { ...driver, id: ID, reason: "name misspelt" },
    writes: "upsertDriver",
  },
  endAssignment: {
    who: "manager",
    form: { id: ID, endsOn: DAY, reason: "left the fleet" },
    writes: "endAssignment",
  },
  anonymizeDriver: {
    who: "manager",
    form: { id: ID, acknowledged: "on" },
    writes: "anonymizeDriver",
  },
  // declarations: what lasts, dated
  declareStandDownEntry: {
    who: "manager",
    form: {
      motorcycleId: ID,
      startsOn: DAY,
      reason: "REPAIR",
      openTask: "on",
      taskTitle: "Repair",
    },
    writes: "declareStandDown",
  },
  returnToServiceEntry: {
    who: "manager",
    form: { id: ID, backOn: DAY, completeTask: "on" },
    writes: "returnToService",
  },
  correctStandDownEntry: {
    who: "manager",
    form: { id: ID, startsOn: DAY, reason: "PAPERS", changeReason: "it was the papers" },
    writes: "correctStandDown",
  },
  voidStandDownEntry: { who: "manager", form: voiding, writes: "voidStandDown" },
  declareSuspensionEntry: {
    who: "manager",
    form: { driverId: ID, startsOn: DAY },
    writes: "declareSuspension",
  },
  endSuspensionEntry: { who: "manager", form: { id: ID, endsOn: DAY }, writes: "endSuspension" },
  correctSuspensionEntry: {
    who: "manager",
    form: { id: ID, startsOn: DAY, changeReason: "a day earlier" },
    writes: "correctSuspension",
  },
  voidSuspensionEntry: { who: "manager", form: voiding, writes: "voidSuspension" },
  saveWorkingWeek: {
    who: "manager",
    form: {
      startsOn: DAY,
      monday: "DUE",
      tuesday: "DUE",
      wednesday: "DUE",
      thursday: "DUE",
      friday: "DUE",
      saturday: "DRIVER",
      sunday: "REST",
      reason: "Sundays off",
    },
    writes: "setWorkingWeek",
  },
  // logbook
  saveLogEntry: { who: "manager", form: note, writes: "createLogEntry" },
  correctLogEntry: {
    who: "manager",
    form: { ...note, id: ID, reason: "the wrong bridge" },
    writes: "updateLogEntry",
  },
  // activity
  saveActivityStart: {
    who: "manager",
    form: { activityStartsOn: DAY, reason: "books typed in late" },
    writes: "updateActivityStart",
  },
  // operation
  saveOperatingDefaults: {
    who: "manager",
    form: { defaultDailyTarget: "6000", defaultMaintenanceShare: "1000", reason: "new season" },
    writes: "updateOperatingDefaults",
  },
  saveOperatingStructure: {
    who: "manager",
    form: {
      timeZone: "Etc/GMT-1",
      currencyCode: "XAF",
      minorUnitExponent: "0",
      pegged: "on",
      foreignCurrencyCode: "EUR",
      foreignMinorUnitExponent: "2",
      pegRate: "655,957",
      reason: "the terms as agreed",
    },
    writes: "updateOperatingStructure",
  },
  saveReminderTimes: {
    who: "manager",
    form: {
      missingRevenueRemindAt: "20:00",
      overdueDebtsRemindAt: "20:15",
      fleetAttentionRemindAt: "07:00",
      reason: "later evenings",
    },
    writes: "updateFleetSettings",
  },
  saveAlertWindows: {
    who: "manager",
    form: {
      paperWarningDays: "45",
      expectedPaperKinds: "INSURANCE",
      expectedDriverPaperKinds: "LICENCE",
      taskSoonDays: "7",
      debtSoonDays: "7",
      catchUpDays: "21",
      repairBillDays: "30",
      reason: "a longer look ahead",
    },
    writes: "updateFleetSettings",
  },
  saveReportThresholds: {
    who: "manager",
    form: {
      targetMetRate: "90",
      completenessGoodFrom: "100",
      completenessFairFrom: "95",
      completenessPoorFrom: "80",
      paybackHorizonWeeks: "156",
      confirmTakingsFromRate: "200",
      reason: "stricter",
    },
    writes: "updateFleetSettings",
  },
  saveLanguageAndMail: {
    who: "manager",
    form: { defaultLocale: "en", mailSenderName: "Flotte", reason: "our name" },
    writes: "updateFleetSettings",
  },
  closeBooks: { who: "manager", form: { through: DAY, acknowledged: "on" }, writes: "closePeriod" },
  // tasks
  createTaskAction: { who: "manager", form: task, writes: "createTask" },
  updateTaskAction: {
    who: "manager",
    form: { ...task, id: ID, reason: "a clearer title" },
    writes: "updateTask",
  },
  completeTaskAction: { who: "manager", form: { id: ID }, writes: "completeTask" },
  reopenTaskAction: { who: "manager", form: { id: ID }, writes: "reopenTask" },
};

// ------------------------------------------------------------------ The sessions

/** An account that runs the platform: a partner in the books, an operator in the console. */
const OPERATOR_SESSION = signedIn("PARTNER", { id: "88888888-8888-4888-8888-888888888888" });

const SESSIONS: ReadonlyArray<readonly [string, SignedInUser | null]> = [
  ["no session", null],
  ["a session that still owes a password", signedIn("MANAGER", { mustChangePassword: true })],
  ["a partner", signedIn("PARTNER")],
  ["a manager", signedIn("MANAGER")],
  ["a managing partner", signedIn("MANAGER_PARTNER")],
  ["a platform operator", OPERATOR_SESSION],
];

type Expected =
  { readonly refused: string } | { readonly redirected: string } | { readonly writes: true };

/** What the row's action must come to, under this session. */
function expected(row: Row, user: SignedInUser | null): Expected {
  const settled = user !== null && !user.mustChangePassword;
  const allowed = (): Expected =>
    row.redirectsTo ? { redirected: row.redirectsTo } : { writes: true };
  switch (row.who) {
    case "anyone":
      return allowed();
    case "owes a password":
      if (user === null) return { redirected: "/sign-in" };
      return user.mustChangePassword ? allowed() : { redirected: "/" };
    case "signed in":
      return settled ? allowed() : { refused: "errors.NON_AUTHENTICATED" };
    case "manager":
      if (!settled) return { refused: "errors.NON_AUTHENTICATED" };
      return user.role === "PARTNER" ? { refused: "errors.NOT_AUTHORISED" } : allowed();
    case "operator":
      if (!settled) return { refused: "errors.NON_AUTHENTICATED" };
      return user.id === OPERATOR_SESSION.id ? allowed() : { refused: "errors.NOT_AUTHORISED" };
  }
}

/** Runs an action to its answer, or to where it redirected. */
async function run(action: Action, fields: Readonly<Record<string, string>> = {}) {
  const formData = new FormData();
  for (const [key, value] of Object.entries(fields)) formData.set(key, value);
  try {
    return { answer: (await action({}, formData)) as Record<string, unknown> | undefined };
  } catch (error) {
    const digest = (error as { digest?: unknown }).digest;
    if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT")) throw error;
    return { redirected: digest.split(";")[2] ?? "" };
  }
}

const isAccount = (value: unknown) =>
  typeof value === "object" && value !== null && "id" in value && "role" in value;

let current: SignedInUser | null = null;

beforeEach(() => {
  jar.clear();
  jar.set("mtm_device", "device-token");
  fakes.resolveSession.mockImplementation(async () => current);
  fakes.currentBusinessDay.mockResolvedValue("2026-09-26");
  fakes.operatingTerms.mockResolvedValue({
    currency: { code: "XOF", minorUnitExponent: 0 },
    fixedRate: null,
    defaultDailyTarget: 6000,
    defaultMaintenanceShare: 1000,
  });
  fakes.fleetSettings.mockResolvedValue(DEFAULT_FLEET_SETTINGS);
  fakes.isRecentlyReauthenticated.mockReturnValue(true);
  fakes.openSession.mockResolvedValue({ token: "fresh-token", expiresAt: new Date(2100, 0, 1) });
  fakes.accountNeedsMfaEnrollment.mockResolvedValue(false);
  fakes.mfaStepAfterPassword.mockResolvedValue("assert");
  fakes.openMfaPending.mockResolvedValue({
    token: "mfa-pending-token",
    expiresAt: new Date(2100, 0, 1),
    userId: ID,
  });
  fakes.signInWithPassword.mockResolvedValue({
    ok: true,
    userId: ID,
    locale: "fr",
    mustChangePassword: false,
    passwordHash: "digest",
  });
  fakes.signupFleet.mockResolvedValue({ userId: ID, fleetId: ID });
  fakes.isPlatformOperator.mockImplementation(async (id) => id === OPERATOR_SESSION.id);
  fakes.openAnotherFleet.mockResolvedValue({ fleetId: OTHER });
  fakes.createInvitation.mockResolvedValue({
    id: ID,
    token: LINK,
    expiresAt: new Date(2100, 0, 1),
  });
  fakes.acceptInvitation.mockResolvedValue({ fleetId: OTHER });
  fakes.acceptInvitationWithNewAccount.mockResolvedValue({ userId: ID, fleetId: OTHER });
  fakes.declarePayment.mockResolvedValue({ id: ID });
  fakes.withdrawDeclaredPayment.mockResolvedValue(undefined);
  fakes.switchSessionFleet.mockResolvedValue({
    fleetId: ID,
    name: "Ada's cabs",
    role: "MANAGER",
  });
  fakes.unlockWithPin.mockResolvedValue({
    ok: true,
    userId: ID,
    pinHash: "digest",
    needsMfa: false,
    passwordHash: "digest",
  });
  fakes.setPin.mockResolvedValue({ deviceToken: "device-token-2" });
  fakes.listTrustedDevices.mockResolvedValue([
    { id: ID, label: null, createdAt: new Date(), lastUsedAt: new Date(), isThisDevice: true },
  ]);
  fakes.forgetTrustedDeviceById.mockResolvedValue(undefined);
  fakes.resetAccountPassword.mockResolvedValue({ temporaryPassword: "temporary" });
  fakes.resetAccountPasswordAsOperator.mockResolvedValue({ temporaryPassword: "temporary" });
  fakes.sendAccountResetLink.mockResolvedValue({ sent: true, email: "ada@example.test" });
  fakes.sendOperatorTestMail.mockResolvedValue({ sent: true, email: "ops@example.test" });
  fakes.closeAccountAccess.mockResolvedValue({ sessions: 1, passkeys: 0 });
  fakes.grantOperator.mockResolvedValue({ userId: OTHER, alreadyOperator: false });
  for (const writer of ["upsertMotorcycle", "upsertDriver", "createLogEntry"] as const) {
    fakes[writer].mockResolvedValue({ id: ID });
  }
  fakes.recordCashCount.mockResolvedValue({ count: { id: ID }, alreadyRecorded: false });
  fakes.correctCashCount.mockResolvedValue({ count: { id: ID }, alreadyRecorded: false });
});

afterEach(() => {
  vi.resetAllMocks();
});

describe("the table", () => {
  it("has a row for every exported action, and none for an action that is gone", () => {
    expect(Object.keys(ROWS).sort()).toEqual(Object.keys(ACTIONS).sort());
  });

  it("reads every action file there is", () => {
    const folder = fileURLToPath(new URL(".", import.meta.url));
    const files = readdirSync(folder).filter(
      (file) => file.endsWith(".ts") && !file.endsWith(".test.ts"),
    );
    expect(files.sort()).toEqual(Object.keys(MODULES).map((name) => `${name}.ts`));
  });
});

describe.each(Object.entries(ROWS))("%s", (name, row) => {
  it.each(SESSIONS)("under %s", async (_, user) => {
    current = user;
    if (user) jar.set("mtm_session", "session-token");
    const action = ACTIONS[name];
    if (!action) throw new Error(`${name} is not exported`);
    const writer = row.writes ? fakes[row.writes] : undefined;
    const outcome = await run(action, row.form);
    const want = expected(row, user);

    if ("refused" in want) {
      expect(outcome).toEqual({ answer: { errorKey: want.refused } });
      if (writer) expect(writer).not.toHaveBeenCalled();
      return;
    }
    if ("redirected" in want) {
      expect(outcome).toEqual({ redirected: want.redirected });
      if (writer) expect(writer).not.toHaveBeenCalled();
      return;
    }

    // Reached the writer: nothing refused on the way, least of all the input.
    if ("answer" in outcome && outcome.answer) {
      expect(outcome.answer).not.toHaveProperty("errorKey");
      expect(outcome.answer).not.toHaveProperty("fieldErrors");
    }
    if (row.needsSession && user === null) {
      if (writer) expect(writer).not.toHaveBeenCalled();
      return;
    }
    if (!row.writes || !writer) {
      throw new Error(`${name} has no writer to reach`);
    }
    expect(writer).toHaveBeenCalledTimes(1);
    const args: unknown[] = writer.mock.calls[0] ?? [];
    if (row.byId) {
      // The console's acts and a joined link name the person by id.
      expect(args).toContain(user?.id);
    } else if (row.who === "anyone" || row.bindsSession) {
      // Nobody signs in on these screens, or the writer is bound to the cookie
      // rather than an Actor argument.
      expect(args.filter(isAccount)).toEqual([]);
    } else {
      expect(args).toContainEqual(expect.objectContaining({ id: user?.id, role: user?.role }));
    }
  });
});

describe("the accounts a manager keeps are never the manager's own", () => {
  it.each([
    "deactivateManagedAccount",
    "resetManagedAccountPassword",
    "eraseManagedAccountPersonalData",
    "updateManagedProfile",
  ])("%s refuses the manager's own id", async (name) => {
    const manager = signedIn("MANAGER");
    current = manager;
    jar.set("mtm_session", "session-token");
    const row = ROWS[name];
    const action = ACTIONS[name];
    if (!row || !action) throw new Error(`${name} has no row`);
    const outcome = await run(action, { ...row.form, id: manager.id });
    expect(outcome).toMatchObject({ answer: { errorKey: expect.any(String) } });
    expect(fakes[row.writes!]).not.toHaveBeenCalled();
  });
});

describe("an act that cannot be undone asks for the password again", () => {
  it.each([
    "openAccount",
    "grantFleetMembership",
    "deactivateManagedAccount",
    "resetManagedAccountPassword",
    "eraseManagedAccountPersonalData",
    "updateManagedProfile",
    "updateOwnRole",
    "anonymizeDriver",
    "closeBooks",
    "saveOperatingStructure",
    "writeOffDebtEntry",
    "setUnlockCode",
    "removeUnlockCode",
    "removePasskey",
    "removeTotp",
  ])("%s writes nothing on a session whose password is not recent", async (name) => {
    current = signedIn("MANAGER");
    jar.set("mtm_session", "session-token");
    fakes.isRecentlyReauthenticated.mockReturnValue(false);
    const row = ROWS[name];
    const action = ACTIONS[name];
    if (!row || !action) throw new Error(`${name} has no row`);
    expect(await run(action, row.form)).toEqual({
      answer: { fieldErrors: { currentPassword: "auth.reauthRequired" } },
    });
    expect(fakes[row.writes!]).not.toHaveBeenCalled();
  });
});

describe("an act that asks for the password only when it writes something off or puts terms back", () => {
  beforeEach(() => {
    current = signedIn("MANAGER");
    jar.set("mtm_session", "session-token");
    fakes.isRecentlyReauthenticated.mockReturnValue(false);
  });

  const refused = { answer: { fieldErrors: { currentPassword: "auth.reauthRequired" } } };

  it("a leaving that writes an advance off", async () => {
    const leaving = {
      ...ROWS.correctDriver!.form,
      status: "LEFT",
      leftOn: DAY,
      advanceId: ID,
      [`advance.${ID}`]: "WRITE_OFF",
    };
    expect(await run(ACTIONS.correctDriver!, leaving)).toEqual(refused);
    expect(fakes.upsertDriver).not.toHaveBeenCalled();

    // Kept open, the advance asks for nothing more than any correction.
    await run(ACTIONS.correctDriver!, { ...leaving, [`advance.${ID}`]: "KEEP" });
    expect(fakes.upsertDriver).toHaveBeenCalledOnce();
  });

  it("a restore of the operating terms or of a write-off", async () => {
    const row = ROWS.revertChangeEntry!;
    fakes.eventAsksForPasswordToRevert.mockResolvedValue(true);
    expect(await run(ACTIONS.revertChangeEntry!, row.form)).toEqual(refused);
    expect(fakes.eventAsksForPasswordToRevert).toHaveBeenCalledWith(ID);
    expect(fakes.revertChange).not.toHaveBeenCalled();

    // Any other restore goes through on the session alone.
    fakes.eventAsksForPasswordToRevert.mockResolvedValue(false);
    await run(ACTIONS.revertChangeEntry!, row.form);
    expect(fakes.revertChange).toHaveBeenCalledOnce();
  });
});

describe.each(
  Object.entries(ROWS).filter(([name, row]) => name !== "signOut" && row.writes !== undefined),
)("%s, when its writer fails", (name, row) => {
  beforeEach(() => {
    current =
      row.who === "operator"
        ? OPERATOR_SESSION
        : signedIn("MANAGER", { mustChangePassword: row.who === "owes a password" });
    jar.set("mtm_session", "session-token");
    fakes.isPlatformOperator.mockImplementation(async (id) => id === OPERATOR_SESSION.id);
  });

  it("answers the writer's refusal on the form, in its own words", async () => {
    const action = ACTIONS[name];
    if (!action || !row.writes) throw new Error(`${name} is not exported`);
    fakes[row.writes].mockRejectedValue(conflict("test.refused", "refused", { count: 3 }));
    expect(await run(action, row.form)).toEqual({
      answer: { errorKey: "test.refused", params: { count: 3 } },
    });
  });

  it("answers anything else as unexpected, logged once and by name only", async () => {
    const action = ACTIONS[name];
    if (!action || !row.writes) throw new Error(`${name} is not exported`);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    fakes[row.writes].mockRejectedValue(new TypeError("SELECT secret"));
    expect(await run(action, row.form)).toEqual({ answer: { errorKey: "errors.INTERNAL" } });
    expect(logged).toHaveBeenCalledTimes(1);
    expect(String(logged.mock.calls[0]?.[0])).toContain('"error":"TypeError"');
    expect(String(logged.mock.calls[0]?.[0])).not.toContain("SELECT");
  });
});

describe.each(
  Object.entries(ROWS).filter(([, row]) => row.form !== undefined && !row.emptyIsValid),
)("%s, sent empty", (name, row) => {
  it("is refused by its schema and writes nothing", async () => {
    current = signedIn("MANAGER", { mustChangePassword: row.who === "owes a password" });
    jar.set("mtm_session", "session-token");
    const action = ACTIONS[name];
    if (!action) throw new Error(`${name} is not exported`);
    const outcome = await run(action);
    expect(outcome).toHaveProperty("answer");
    const answer = "answer" in outcome ? outcome.answer : undefined;
    expect(answer?.errorKey ?? answer?.fieldErrors).toBeDefined();
    expect(fakes[row.writes!]).not.toHaveBeenCalled();
  });
});

describe.each(Object.entries(ROWS).filter(([, row]) => row.form?.amount !== undefined))(
  "%s, with an amount that is not one",
  (name, row) => {
    it("says so beside the amount, and writes nothing", async () => {
      current = row.who === "operator" ? OPERATOR_SESSION : signedIn("MANAGER");
      fakes.isPlatformOperator.mockImplementation(async (id) => id === OPERATOR_SESSION.id);
      jar.set("mtm_session", "session-token");
      const action = ACTIONS[name];
      if (!action) throw new Error(`${name} is not exported`);
      expect(await run(action, { ...row.form, amount: "six" })).toEqual({
        answer: { fieldErrors: { amount: "validation.amountInteger" } },
      });
      expect(fakes[row.writes!]).not.toHaveBeenCalled();
    });
  },
);

describe("a password once changed leads on, whatever this browser's cookies do", () => {
  // The change is made when the writer returns; a failure tidying the cookies
  // after it must not read as a refusal, since the old password no longer
  // opens anything and a second attempt would only be refused.

  it("sends the holder of a changed password to sign in with it", async () => {
    current = signedIn("MANAGER");
    jar.set("mtm_session", "session-token");
    fakes.closeSession.mockRejectedValue(new Error("connection reset"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await run(MODULES.security.updatePassword, ROWS.updatePassword?.form)).toEqual({
      redirected: "/sign-in?notice=passwordChanged",
    });
    expect(fakes.changePassword).toHaveBeenCalledTimes(1);
    expect(String(logged.mock.calls[0]?.[0])).toContain("settings.password.change.cookies.failed");
  });

  it("opens a fresh session once a temporary password is replaced", async () => {
    current = signedIn("MANAGER", { mustChangePassword: true });
    jar.set("mtm_session", "session-token");
    expect(await run(MODULES.auth.chooseOwnPassword, ROWS.chooseOwnPassword?.form)).toEqual({
      redirected: "/",
    });
    expect(jar.get("mtm_session")).toBe("fresh-token");
  });

  it("sends to sign in, not back to the form, when that session cannot be opened", async () => {
    current = signedIn("MANAGER", { mustChangePassword: true });
    jar.set("mtm_session", "session-token");
    fakes.openSession.mockRejectedValue(new Error("connection reset"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await run(MODULES.auth.chooseOwnPassword, ROWS.chooseOwnPassword?.form)).toEqual({
      redirected: "/sign-in?notice=passwordChanged",
    });
    expect(fakes.changePassword).toHaveBeenCalledTimes(1);
    expect(String(logged.mock.calls[0]?.[0])).toContain("auth.choosePassword.session.failed");
  });
});

describe("money is routed only where the form said", () => {
  // The forms always send the account (and the adjustment its direction); a
  // request without one is refused beside the field rather than defaulted
  // into the cash box, which would move money nobody chose to move.
  it.each([
    ["createPayout", "account"],
    ["createMotorcycleSale", "account"],
    ["createAdjustment", "account"],
    ["createAdjustment", "direction"],
    ["createCashCount", "account"],
  ])("%s without its %s writes nothing", async (name, field) => {
    current = signedIn("MANAGER");
    jar.set("mtm_session", "session-token");
    const row = ROWS[name];
    const action = ACTIONS[name];
    if (!row?.form || !action) throw new Error(`${name} has no row`);
    const { [field]: _dropped, ...rest } = row.form;
    const outcome = await run(action, rest);
    expect(outcome).toMatchObject({ answer: { fieldErrors: { [field]: expect.any(String) } } });
    expect(fakes[row.writes!]).not.toHaveBeenCalled();
  });
});

describe("the ways in", () => {
  const { signIn, unlock } = MODULES.auth;

  it("says why a password was refused, with what its sentence needs", async () => {
    fakes.signInWithPassword.mockResolvedValue({
      ok: false,
      messageKey: "auth.tooManyAttempts",
      params: { minutes: 15 },
    });
    expect(await run(signIn, ROWS.signIn?.form)).toEqual({
      answer: { errorKey: "auth.tooManyAttempts", params: { minutes: 15 } },
    });
    expect(fakes.openSession).not.toHaveBeenCalled();
  });

  it("sends a temporary password straight to the screen that replaces it", async () => {
    fakes.signInWithPassword.mockResolvedValue({
      ok: true,
      userId: ID,
      locale: "en",
      mustChangePassword: true,
      passwordHash: "digest",
    });
    expect(await run(signIn, ROWS.signIn?.form)).toEqual({ redirected: "/change-password" });
    expect(jar.get("mtm_session")).toBe("fresh-token");
  });

  it("asks for the passkey before any session opens", async () => {
    fakes.mfaStepAfterPassword.mockResolvedValue("assert");
    expect(await run(signIn, ROWS.signIn?.form)).toEqual({ redirected: "/mfa" });
    expect(fakes.openSession).not.toHaveBeenCalled();
    expect(jar.get("mtm_mfa")).toBe("mfa-pending-token");
  });

  it("opens a gated session for an account that owes its first passkey", async () => {
    fakes.mfaStepAfterPassword.mockResolvedValue("enroll");
    expect(await run(signIn, ROWS.signIn?.form)).toEqual({ redirected: "/enroll-mfa" });
    expect(jar.get("mtm_session")).toBe("fresh-token");
  });

  it("lets a suite that skips enrollment straight in", async () => {
    fakes.mfaStepAfterPassword.mockResolvedValue("none");
    expect(await run(signIn, ROWS.signIn?.form)).toEqual({ redirected: "/" });
    expect(jar.get("mtm_session")).toBe("fresh-token");
    expect(fakes.openMfaPending).not.toHaveBeenCalled();
  });

  it("refuses a code on a browser that holds no device, and says nothing more", async () => {
    jar.delete("mtm_device");
    expect(await run(unlock, { pin: "2468" })).toEqual({
      answer: { errorKey: "auth.pinIncorrect" },
    });
    expect(fakes.unlockWithPin).not.toHaveBeenCalled();
  });

  it("says a wrong code is wrong, and keeps the device", async () => {
    fakes.unlockWithPin.mockResolvedValue({ ok: false, messageKey: "auth.pinIncorrect" });
    expect(await run(unlock, { pin: "2468" })).toEqual({
      answer: { errorKey: "auth.pinIncorrect" },
    });
    expect(jar.get("mtm_device")).toBe("device-token");
  });

  it("sends a stale MFA stamp to assert, and keeps the device", async () => {
    fakes.unlockWithPin.mockResolvedValue({
      ok: true,
      userId: ID,
      pinHash: "digest",
      needsMfa: true,
      passwordHash: "digest",
    });
    expect(await run(unlock, { pin: "2468" })).toEqual({ redirected: "/mfa" });
    expect(fakes.openMfaPending).toHaveBeenCalledOnce();
    expect(fakes.openSession).not.toHaveBeenCalled();
    expect(jar.get("mtm_mfa")).toBe("mfa-pending-token");
    expect(jar.get("mtm_device")).toBe("device-token");
  });

  it("forgets the device once the code is spent, and says so on the password form", async () => {
    fakes.unlockWithPin.mockResolvedValue({
      ok: false,
      forgotten: true,
      messageKey: "auth.pinLockedOut",
    });
    expect(await run(unlock, { pin: "2468" })).toEqual({
      redirected: "/sign-in?password=1&notice=pinLockedOut",
    });
    expect(jar.has("mtm_device")).toBe(false);
  });
});
