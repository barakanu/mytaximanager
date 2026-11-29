/**
 * The vocabulary of the business.
 *
 * These live here, not in the database schema, because they describe the
 * operation rather than its storage: a "shortfall reason" is something a
 * manager says at the end of a rainy day, and it would still mean that if the
 * data were kept in a spreadsheet.
 *
 * The database holds each vocabulary in one of two ways, and
 * `packages/database/prisma/domain-vocabulary.test.ts` reads both back and
 * fails the build the moment one disagrees with the domain — the duplication
 * is mechanical and checked, never a second opinion:
 *
 * - the vocabularies below are Prisma enums, because a `.prisma` file cannot
 *   import TypeScript and these were there first;
 * - `PaperKind`, `TaskRecurrence`, `TaskStatus`, `LogEntryKind`,
 *   `StandDownReason`, `DayKind` and `AuditAction` are text columns under a
 *   CHECK. A new vocabulary takes this
 *   form: a CHECK is swapped in a migration either way, where a Prisma enum
 *   only grows (by `ALTER TYPE … ADD VALUE`) and never loses a member.
 */

export const Role = {
  /** Runs the fleet on the ground: records revenue, expenses, drivers. */
  MANAGER: "MANAGER",
  /**
   * Runs the fleet and holds capital: same operational powers as a manager,
   * and may be named on contributions and payouts like a partner.
   */
  MANAGER_PARTNER: "MANAGER_PARTNER",
  /** Invests remotely: reads everything, records their own contributions. */
  PARTNER: "PARTNER",
} as const;
export type Role = (typeof Role)[keyof typeof Role];

export const FleetStatus = {
  TRIAL: "TRIAL",
  ACTIVE: "ACTIVE",
  SUSPENDED: "SUSPENDED",
} as const;
export type FleetStatus = (typeof FleetStatus)[keyof typeof FleetStatus];

export function fleetCanWrite(
  fleet: {
    readonly status: FleetStatus;
    readonly trialEndsAt: Date | null;
    readonly paidThroughOn: Date | null;
  },
  now: Date,
): boolean {
  if (fleet.status === FleetStatus.TRIAL) {
    return fleet.trialEndsAt !== null && now.getTime() < fleet.trialEndsAt.getTime();
  }
  if (fleet.status !== FleetStatus.ACTIVE) return false;
  if (fleet.paidThroughOn === null) return true;
  return utcDay(now) <= utcDay(fleet.paidThroughOn);
}

function utcDay(day: Date): string {
  return day.toISOString().slice(0, 10);
}

/**
 * The roles that record the day's work: a manager, or a managing partner.
 *
 * A list as well as a predicate, because a query asks it too — "every active
 * manager" is this list, read by the services, never the two names spelt again.
 */
export const FLEET_MANAGER_ROLES: readonly Role[] = [Role.MANAGER, Role.MANAGER_PARTNER];

/** The roles that may be named on a contribution or a payout: who holds capital. */
export const CAPITAL_PARTNER_ROLES: readonly Role[] = [Role.PARTNER, Role.MANAGER_PARTNER];

/** Records the day's work: manager, or a managing partner. */
export function isFleetManager(role: Role): boolean {
  return FLEET_MANAGER_ROLES.includes(role);
}

/** May be named on a contribution or payout. */
export function isCapitalPartner(role: Role): boolean {
  return CAPITAL_PARTNER_ROLES.includes(role);
}

/**
 * Whether a motorcycle is still the fleet's. Off the road for a while (at the
 * garage, waiting for its papers) is a dated stand-down, never a status: a
 * status has no date, and a past day was read with today's
 * (`expectation.ts`).
 */
export const MotorcycleStatus = {
  ACTIVE: "ACTIVE",
  SOLD: "SOLD",
} as const;
export type MotorcycleStatus = (typeof MotorcycleStatus)[keyof typeof MotorcycleStatus];

/**
 * Whether a driver is still with the fleet. Suspended is derived from a dated
 * suspension, never stored.
 */
export const DriverStatus = {
  ACTIVE: "ACTIVE",
  LEFT: "LEFT",
} as const;
export type DriverStatus = (typeof DriverStatus)[keyof typeof DriverStatus];

export const RevenueType = {
  /** A full day, at or above the motorcycle's daily target. */
  FULL_DAY: "FULL_DAY",
  HALF_DAY: "HALF_DAY",
  /** Any other amount below the target. */
  PARTIAL: "PARTIAL",
  /** Nothing collected. The row exists to carry its reason. */
  NONE: "NONE",
} as const;
export type RevenueType = (typeof RevenueType)[keyof typeof RevenueType];

/**
 * Why a day fell short.
 *
 * MAINTENANCE, PUBLIC_HOLIDAY and GRANTED_DAY are deliberate stand-downs and
 * are excluded from the adjusted target; everything else is a setback endured.
 */
export const ShortfallReason = {
  RAIN: "RAIN",
  BREAKDOWN: "BREAKDOWN",
  MAINTENANCE: "MAINTENANCE",
  FUEL_SHORTAGE: "FUEL_SHORTAGE",
  DRIVER_ABSENT: "DRIVER_ABSENT",
  NO_DRIVER: "NO_DRIVER",
  GRANTED_DAY: "GRANTED_DAY",
  PUBLIC_HOLIDAY: "PUBLIC_HOLIDAY",
  INCIDENT: "INCIDENT",
  OTHER: "OTHER",
} as const;
export type ShortfallReason = (typeof ShortfallReason)[keyof typeof ShortfallReason];

export const ExpenseCategory = {
  ACQUISITION: "ACQUISITION",
  REPAIR: "REPAIR",
  PARTS: "PARTS",
  MAINTENANCE: "MAINTENANCE",
  /** Registration, plates, roadworthiness, road tax, trade licence. */
  ADMINISTRATIVE: "ADMINISTRATIVE",
  INSURANCE: "INSURANCE",
  FUEL: "FUEL",
  /** Helmets, vests, rain gear, parking subscription. */
  EQUIPMENT: "EQUIPMENT",
  LABOUR: "LABOUR",
  /** Historical only — new advances are DebtType.DRIVER_LOAN. */
  DRIVER_ADVANCE: "DRIVER_ADVANCE",
  /** Incident recovery and other one-off events. */
  EXCEPTIONAL: "EXCEPTIONAL",
  OTHER: "OTHER",
} as const;
export type ExpenseCategory = (typeof ExpenseCategory)[keyof typeof ExpenseCategory];

/**
 * Spending that is capital rather than cost: buying a motorcycle.
 *
 * The motorcycle is in the fleet's value from the day it is bought, so its
 * price is never an operating expense as well — or the month a partner's money
 * became a motorcycle would read as a loss. Every figure of operating cost, in
 * code or in a query, leaves these out through this list.
 */
export const CAPITAL_EXPENSE_CATEGORIES: readonly ExpenseCategory[] = [ExpenseCategory.ACQUISITION];

/** A cost of running the fleet, as opposed to capital spent on it. */
export function isOperatingCategory(category: ExpenseCategory): boolean {
  return !CAPITAL_EXPENSE_CATEGORIES.includes(category);
}

export const Account = {
  CASH: "CASH",
  MAINTENANCE_FUND: "MAINTENANCE_FUND",
} as const;
export type Account = (typeof Account)[keyof typeof Account];

/**
 * The work the maintenance fund is set aside for: a repair, its parts, a
 * service. Paid from the fund unless the manager says otherwise.
 */
const FUND_CATEGORIES: readonly ExpenseCategory[] = [
  ExpenseCategory.REPAIR,
  ExpenseCategory.PARTS,
  ExpenseCategory.MAINTENANCE,
];

/**
 * The account an expense of `category` is paid from unless the manager
 * chooses another: the maintenance fund for the work it is set aside for,
 * the cash box for everything else. A default, offered on every form that
 * records an expense; never a rule the server enforces.
 */
export function defaultExpenseAccount(category: ExpenseCategory): Account {
  return FUND_CATEGORIES.includes(category) ? Account.MAINTENANCE_FUND : Account.CASH;
}

/**
 * Whether an expense of `category` may name the immobilisation it paid for:
 * the same work the fund is set aside for — a repair, its parts, a service.
 * The database holds the same list (`expenses_stand_down_is_a_repair_cost`).
 */
export function paysForStandDown(category: ExpenseCategory): boolean {
  return FUND_CATEGORIES.includes(category);
}

export const DebtType = {
  /** Balance owed on a motorcycle purchase, or on a cost recorded on credit. */
  SUPPLIER: "SUPPLIER",
  /** Advance granted to a driver. */
  DRIVER_LOAN: "DRIVER_LOAN",
  /** Money that arrived in an account and is owed back to whoever lent it. */
  CASH_LOAN: "CASH_LOAN",
  /**
   * Takings a driver did not hand over, and still owes. Nothing left the
   * drawer: cash arrives when it is paid back.
   */
  DRIVER_ARREARS: "DRIVER_ARREARS",
} as const;
export type DebtType = (typeof DebtType)[keyof typeof DebtType];

/** An advance a driver still owes the fleet: cash that left the drawer. */
export function isDriverAdvance(type: DebtType): boolean {
  return type === DebtType.DRIVER_LOAN;
}

/**
 * What a driver owes the fleet: an advance, or a short day's gap.
 *
 * Both are collected the same way. Only the advance moved cash when it was
 * opened.
 */
export function isDriverReceivable(type: DebtType): boolean {
  return type === DebtType.DRIVER_LOAN || type === DebtType.DRIVER_ARREARS;
}

/**
 * What the fleet still owes: a supplier bill, or money borrowed.
 *
 * What a driver owes the fleet is a receivable, and is never added to these.
 */
export function isFleetLiability(type: DebtType): boolean {
  return type === DebtType.SUPPLIER || type === DebtType.CASH_LOAN;
}

/**
 * How opening this debt moves cash, if it does.
 *
 * An advance takes money out; a cash loan brings it in; a supplier balance
 * and a shortfall owed wait for their repayment. The sign of the `LOAN`
 * line, and whether the form asks for an account, are this answer.
 */
export function loanCashFlow(type: DebtType): "in" | "out" | null {
  if (type === DebtType.DRIVER_LOAN) return "out";
  if (type === DebtType.CASH_LOAN) return "in";
  return null;
}

/**
 * How repaying this debt moves cash.
 *
 * Collecting what a driver owes brings cash in. Paying what the fleet owes
 * takes it out.
 */
export function repaymentCashFlow(type: DebtType): "in" | "out" {
  return isDriverReceivable(type) ? "in" : "out";
}

export const LedgerEntryKind = {
  REVENUE: "REVENUE",
  EXPENSE: "EXPENSE",
  CONTRIBUTION: "CONTRIBUTION",
  REPAYMENT: "REPAYMENT",
  /** Cash leaving as an advance, or arriving as a cash loan. */
  LOAN: "LOAN",
  /** Movement between the two accounts. */
  TRANSFER: "TRANSFER",
  /** Manual correction, always justified. */
  ADJUSTMENT: "ADJUSTMENT",
  REVERSAL: "REVERSAL",
  /** Money received for a motorcycle that left the fleet. */
  SALE: "SALE",
  /** Money paid out to a partner from the operation's cash. */
  PAYOUT: "PAYOUT",
} as const;
export type LedgerEntryKind = (typeof LedgerEntryKind)[keyof typeof LedgerEntryKind];

/**
 * What a change was, as the audit trail names it: the history screen labels
 * each one, and a revert asks which of them can be undone.
 *
 * `audit_events.action` is text under a CHECK allowing exactly these
 * (`audit_events_action_known`); the services are its only writers besides
 * the owner tools' `CREATE` and `PASSWORD_RESET`. It lives here so the labels
 * can be held to it (`enum-labels.test.ts` in `@mtm/platform/i18n`), which may import
 * the domain and not the services.
 */
export const AuditAction = {
  CREATE: "CREATE",
  UPDATE: "UPDATE",
  DELETE: "DELETE",
  /** A money document cancelled; the ledger holds its reversal. */
  VOID: "VOID",
  /** A money document replaced by a successor under the same lineage. */
  CORRECT: "CORRECT",
  /** A prior change undone by writing the previous state again. */
  REVERT: "REVERT",
  /** Personal identifiers scrubbed; the row stays for ledger attribution. */
  ANONYMIZE: "ANONYMIZE",
  DEACTIVATE: "DEACTIVATE",
  REACTIVATE: "REACTIVATE",
  PASSWORD_CHANGED: "PASSWORD_CHANGED",
  /** A temporary password set by a manager, a platform operator or the break-glass script. */
  PASSWORD_RESET: "PASSWORD_RESET",
  PIN_SET: "PIN_SET",
  PIN_CLEARED: "PIN_CLEARED",
  DEVICE_FORGOTTEN: "DEVICE_FORGOTTEN",
  SESSION_REVOKED: "SESSION_REVOKED",
  SESSIONS_CLOSED: "SESSIONS_CLOSED",
  /** The books closed through a day; nothing posts on or before it again. */
  PERIOD_CLOSED: "PERIOD_CLOSED",
  /** A screen was opened: a fiche, a day, an account, or any other page. */
  VIEW: "VIEW",
  /** A file of the books, or one person's data, was taken. */
  EXPORT: "EXPORT",
  /** This session was closed. */
  SIGN_OUT: "SIGN_OUT",
  /** A password was refused. The secret itself is never written. */
  SIGN_IN_FAILED: "SIGN_IN_FAILED",
  /** An unlock code was refused. */
  UNLOCK_FAILED: "UNLOCK_FAILED",
  /** A WebAuthn authenticator was bound to an account. */
  WEBAUTHN_REGISTERED: "WEBAUTHN_REGISTERED",
  /** A WebAuthn authenticator was removed from an account. */
  WEBAUTHN_REMOVED: "WEBAUTHN_REMOVED",
  /** A TOTP authenticator was bound to an account. */
  TOTP_REGISTERED: "TOTP_REGISTERED",
  /** A TOTP authenticator was removed from an account. */
  TOTP_REMOVED: "TOTP_REMOVED",
  /** A second-factor assertion was refused. */
  MFA_FAILED: "MFA_FAILED",
  /** A signed-in account was refused a role-gated act. */
  AUTHORIZATION_DENIED: "AUTHORIZATION_DENIED",
  /** A platform operator sent an account the link to choose a new password. */
  RESET_LINK_SENT: "RESET_LINK_SENT",
  /** A platform operator lifted the sign-in block on an account. */
  SIGN_IN_UNBLOCKED: "SIGN_IN_UNBLOCKED",
  /** An account was named a platform operator. */
  OPERATOR_GRANTED: "OPERATOR_GRANTED",
  /** An account stopped being a platform operator. */
  OPERATOR_REVOKED: "OPERATOR_REVOKED",
} as const;
export type AuditAction = (typeof AuditAction)[keyof typeof AuditAction];

/**
 * The members of an enum, in declaration order: what a screen builds a choice
 * from, so a value added here reaches the screens without anyone remembering to.
 */
export function membersOf<T extends Record<string, string>>(subject: T): T[keyof T][] {
  return Object.values(subject) as T[keyof T][];
}

/**
 * Whether a string — a select's value, read off a form — is a member of an
 * enum, so a screen can hold it as that enum rather than assert that it is.
 */
export function isMemberOf<T extends Record<string, string>>(
  subject: T,
  value: string,
): value is T[keyof T] {
  return (Object.values(subject) as string[]).includes(value);
}

/**
 * Categories offered when recording a new expense.
 *
 * `DRIVER_ADVANCE` is historical only: an advance belongs on Debts, where
 * opening posts a receivable and takes cash out of the box. Kept on the enum
 * so existing expense rows still render.
 */
export function expenseCategoriesForEntry(): ExpenseCategory[] {
  return membersOf(ExpenseCategory).filter(
    (category) => category !== ExpenseCategory.DRIVER_ADVANCE,
  );
}
