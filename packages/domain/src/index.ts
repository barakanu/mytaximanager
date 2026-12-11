/**
 * The business rules, and nothing else.
 *
 * No database, no framework, no I/O. Everything here is a pure function over
 * plain values, which is what makes the rules testable in milliseconds and
 * readable without knowing how anything is stored — and what lets the same
 * rules run a fleet in any country by changing terms rather than code.
 *
 * This is the package's public surface, named symbol by symbol: what another
 * package imports, and nothing only a sibling module or a test uses. The
 * schemas are `@mtm/domain/validation`, the refusals `@mtm/domain/errors`, the
 * queue's limits `@mtm/domain/sync`.
 */

export {
  EMAIL_VERIFY_LIFETIME_DAYS,
  INVITATION_LIFETIME_DAYS,
  PASSWORD_MIN_LENGTH,
  PASSWORD_RESET_LIFETIME_MINUTES,
  PIN_MAX_DIGITS,
  PIN_MIN_DIGITS,
  PIN_PATTERN,
  REAUTH_WINDOW_MINUTES,
  SESSION_LIFETIME_DAYS,
  TEMPORARY_PASSWORD_LIFETIME_HOURS,
  TRUSTED_DEVICE_MFA_DAYS,
} from "./credentials";
export { passwordIsGuessable } from "./passwords";
export {
  LEGACY_FLEET_ID,
  TRIAL_DAYS,
  isKnownCurrency,
  shouldRemindPaidThroughEnding,
  shouldRemindTrialEnding,
  signupOperationSeed,
  subscriptionNudge,
  trialEndsAt,
  utcCalendarDaysUntil,
} from "./billing";
export {
  EXAMPLE_TERMS,
  MAX_MINOR_UNIT_EXPONENT,
  type FixedRate,
  type OperatingTerms,
  type OperationSeed,
  type Weekday,
  foreignCurrencyOf,
  operatingStructureBreaches,
  withSeedWorkingDays,
} from "./operating-terms";
export { OPERATION } from "./operation";
export {
  BILLING_PERIODS,
  FLEET_REFERENCE_PATTERN,
  MAX_MONTHS_PER_PAYMENT,
  MAX_TRIAL_EXTENSION_DAYS,
  PLANS,
  PaymentMethod,
  PaymentStatus,
  type PlanTerms,
  SubscriptionPlan,
  coverageFor,
  creditNoteNumber,
  creditNoteNumberPrefix,
  type VatRegime,
  invoiceNumber,
  invoiceNumberPrefix,
  invoiceTotals,
  planFor,
  priceCurrencyFor,
  priceFor,
} from "./pricing";
export { type InvoiceClause, invoiceClauses, isSiret } from "./invoice-mentions";
export {
  EMPTY_PLATFORM_PROFILE,
  type InvoiceIssuer,
  type PaymentChannels,
  type PlatformProfile,
  type ReadinessGap,
  type SupportContact,
  invoiceIssuerOf,
  legalIdentityOf,
  operatorNotifyAddressOf,
  paymentChannelsOf,
  readinessGaps,
  supportContactOf,
} from "./platform-profile";
export {
  type StoredOperatingTerms,
  termsFromStorage,
  toStoredOperatingTerms,
} from "./stored-terms";
export {
  DEFAULT_FLEET_SETTINGS,
  FLEET_SETTING_BOUNDS,
  type FleetSettings,
  type MinuteOfDay,
  type ReminderTimes,
  expectedPaperKindsOf,
  fleetSettingsBreaches,
  reminderTimesOn,
  rescheduleReminders,
  timeOfDayText,
} from "./fleet-settings";
export {
  Account,
  AuditAction,
  CAPITAL_EXPENSE_CATEGORIES,
  CAPITAL_PARTNER_ROLES,
  DebtType,
  DriverStatus,
  ExpenseCategory,
  FleetStatus,
  FLEET_MANAGER_ROLES,
  LedgerEntryKind,
  MotorcycleStatus,
  RevenueType,
  Role,
  ShortfallReason,
  defaultExpenseAccount,
  expenseCategoriesForEntry,
  fleetCanWrite,
  isCapitalPartner,
  isDriverAdvance,
  isDriverReceivable,
  isFleetLiability,
  isFleetManager,
  isMemberOf,
  loanCashFlow,
  repaymentCashFlow,
  isOperatingCategory,
  membersOf,
  paysForStandDown,
} from "./enums";
export { type CurrencyTerms, toMajorString, toMajorUnits } from "./money/amount";
export {
  type MoneyFormatOptions,
  type MoneyRun,
  formatMoney,
  formatMoneyRuns,
} from "./money/format";
export { type AmountReading, readMajorInput } from "./money/input";
export { amountsAgreeAtPeg, foreignToOperating, operatingToForeign, rateText } from "./money/peg";
export { changeAgainst, percentageOf } from "./money/ratio";
export { type CsvValue, UTF8_BOM, csvRow } from "./csv";
export {
  type BusinessDay,
  businessDayOf,
  businessDayOrNull,
  businessDayToDate,
  dateToBusinessDay,
  toBusinessDay,
  todayIn,
  zonedInstant,
} from "./calendar/business-day";
export {
  addDays,
  calendarBetween,
  dayCount,
  dayOfWeek,
  daysBetween,
  endOfMonth,
  endOfWeek,
  isWorkingDay,
  startOfMonth,
  startOfWeek,
  workingDaysBetween,
} from "./calendar/arithmetic";
export {
  PERIOD_PRESETS,
  type PeriodPreset,
  type PeriodWindow,
  previousPeriod,
} from "./calendar/period";
export { type TrendGranularity, quarterOf, trendBuckets } from "./calendar/trend";
export {
  isPlannedStandDown,
  needsShortfallReason,
  prepareRevenue,
  revenueBreaches,
  suggestRevenueType,
} from "./revenue";
export {
  type Calendar,
  DayKind,
  type Expectation,
  type ExpectationKind,
  StandDownReason,
  type WeekKinds,
  buildCalendar,
  dayKindOn,
  driverOnDutyOn,
  dueWeekdays,
  expectationOf,
  owesTarget,
  termsOn,
  weekKindsOf,
} from "./expectation";
export { lastOwedDay } from "./owed-days";
export {
  type DayEntry,
  entryRefusal,
  offeredShortfallReasons,
  suggestedEntryFor,
} from "./day-entry";
export { type Retention, suggestedRetention } from "./retention";
export { cashCountBreaches, cashCountVariance } from "./cash-count";
export { creditWordingBreaches } from "./expense-credit";
export { arrearsGap } from "./arrears";
export { type TakingsCost, takingsCostAccount, takingsCostBreaches } from "./takings-cost";
export {
  type AccountBalances,
  type DraftLedgerEntry,
  draftContributionEntry,
  draftExpenseEntry,
  draftLoanEntry,
  draftCashCountEntry,
  draftPayoutEntry,
  draftRepaymentEntry,
  draftReversalEntry,
  draftRevenueEntries,
  draftSaleEntry,
  draftTransferEntries,
} from "./ledger";
export { type MovementSize, movementOf, movementSize } from "./movement";
export {
  type DebtDue,
  type DebtParty,
  type DebtStanding,
  debtPartyName,
  debtStanding,
  dueDateBreaches,
  isDueSoon,
  isOverdue,
  rankByUrgency,
} from "./debt";
export { type Holding, type ServiceWindow, isArchivedOn, isInService, isOwnedOn } from "./fleet";
export { happenedBy, stoodAtEndOf } from "./as-it-stood";
export {
  type MotorcycleForPerformance,
  type Performance,
  type PlannedStandDownReason,
  type RevenueForPerformance,
  computePerformance,
  indexRevenues,
  performanceByMotorcycle,
} from "./performance";
export { type CoverageState, type DayCoverage, coverageByDay, coverageState } from "./coverage";
export {
  type MotorcycleProfitability,
  computeMotorcycleProfitability,
  fleetRecovery,
} from "./profitability";
export {
  type CapitalSummary,
  computeCapitalSummary,
  operatingResult,
  partnerPosition,
  returnDirection,
} from "./capital";
export {
  PAPER_KINDS,
  PAPER_STATUS_SEVERITY,
  PaperKind,
  type PaperCoverage,
  type PaperStatus,
  currentPapers,
  paperCoverage,
  paperStatus,
} from "./papers";
export {
  DRIVER_PAPER_KINDS,
  DriverPaperKind,
  expectedDriverPaperKindsOf,
  licenceOnFile,
} from "./driver-papers";
export {
  TASK_SECTIONS,
  TaskRecurrence,
  type TaskSection,
  TaskStatus,
  nextDueOnAfter,
  tasksBySection,
  taskUrgency,
} from "./tasks";
export { LOG_ENTRY_KINDS, LogEntryKind, MAX_LOG_ENTRY_TEXT } from "./logbook";
