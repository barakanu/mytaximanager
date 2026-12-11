/**
 * Application services.
 *
 * Everything that writes to the database goes through here, so a transaction is
 * never spread across a page and an action. Shared by the web application and
 * the scheduler, which is why it is a package rather than a folder in the app.
 *
 * The public surface is what the apps import. Sync writers, restore hooks and
 * other internals stay on deep imports inside this package.
 */

export type { Actor } from "./shared/actor";
export {
  activityStartForDisplay,
  calendarBounds,
  currentBusinessDay,
  operatingTerms,
  operatingTermsForDisplay,
  structureIsFixed,
  updateActivityStart,
  updateOperatingDefaults,
  updateOperatingStructure,
} from "./shared/terms";
export { earliestRecordedFact } from "./shared/activity-start";
export {
  type FleetSettingsChange,
  fleetSettings,
  fleetSettingsForDisplay,
  updateFleetSettings,
} from "./shared/fleet-settings";
export type { ManagedAccount } from "./identity/accounts/lookup";
export {
  listManagedAccounts,
  listPartners,
  managedAccount,
  temporaryPasswordExpired,
} from "./identity/accounts/lookup";
export {
  createAccount,
  deactivateAccount,
  grantMembership,
  eraseAccountPersonalData,
  reactivateAccount,
  updateAccountProfile,
} from "./identity/accounts/lifecycle";
export {
  fleetProfile,
  openAnotherFleet,
  signupFleet,
  updateFleetProfile,
  type FleetChoice,
  type SignupInput,
} from "./identity/signup";
export { fleetBillingView, fleetMayWrite } from "./billing/fleet-access";
export {
  declarePayment,
  paymentReceipt,
  subscriptionView,
  withdrawDeclaredPayment,
  type PaymentReceipt,
  type SubscriptionPayment,
  type LastRenewal,
  type SubscriptionView,
} from "./billing/subscription";
export { isPlatformOperator } from "./platform/operators";
export {
  type PlatformAccount,
  closeAccountAccess,
  platformAccount,
  platformAccounts,
  resetAccountPasswordAsOperator,
  sendAccountResetLink,
  unblockAccountSignIn,
} from "./platform/support";
export {
  platformBlockedAccounts,
  platformSecurityEvents,
  platformSecurityPressure,
} from "./platform/security";
export { platformStatus, sendOperatorTestMail } from "./platform/status";
export { grantOperator, operatorRoster, revokeOperator } from "./platform/roster";
export { mfaCoverage, mfaRequired, platformAccountsWithoutMfa } from "./platform/mfa";
export type { AccountWithoutMfa } from "./platform/mfa";
export {
  ENDING_SOON_DAYS,
  RECENT_SIGNUP_DAYS,
  platformFleet,
  platformFleets,
  platformOverview,
  platformPayments,
  platformPaymentsCsv,
  platformReceipt,
  type PlatformFleet,
  type PlatformFleetDetail,
  type PlatformOverview,
  type PlatformPayment,
} from "./platform/console";
export {
  confirmPayment,
  recordPayment,
  rejectPayment,
  voidPayment,
  type PaymentFigures,
} from "./platform/payments";
export { extendTrial, reopenFleet, suspendFleet } from "./platform/access";
export { platformActivation, type PlatformActivation } from "./platform/activation";
export {
  platformFeedback,
  submitProductFeedback,
  type PlatformFeedbackNote,
} from "./platform/feedback";
export {
  accountNotices,
  markAccountNoticeRead,
  markAllAccountNoticesRead,
  unreadAccountNoticeCount,
  type AccountNoticeView,
} from "./notifications/account-notices";
export { platformProfile, updatePlatformProfile } from "./platform/profile";
export { isEmailConfigured } from "./notifications/email";
export {
  completePasswordReset,
  passwordResetHolder,
  purgeExpiredPasswordResets,
  requestPasswordReset,
} from "./identity/password-recovery";
export {
  acceptInvitation,
  acceptInvitationWithNewAccount,
  createInvitation,
  invitationForToken,
  listPendingInvitations,
  revokeInvitation,
  type InvitationView,
  type PendingInvitation,
} from "./identity/invitations";
export {
  fleetSetupProgress,
  nextRequiredSetupStep,
  type FleetSetupProgress,
  type RequiredSetupStep,
} from "./identity/fleet-setup";
export {
  confirmEmailVerification,
  purgeExpiredEmailVerifications,
  sendOwnEmailVerification,
} from "./identity/email-verification";
export { changePassword, resetAccountPassword } from "./identity/accounts/credentials";
export type { ConnectionEventView } from "./identity/connections";
export { listConnectionHistory } from "./identity/connections";
export type { AccountFleet, SignedInAccount } from "./identity/sessions";
export {
  closeAllSessions,
  closeSession,
  listAccountFleets,
  listDeviceSessions,
  openSession,
  purgeExpiredSessions,
  resolveSession,
  revokeDeviceSession,
  switchSessionFleet,
} from "./identity/sessions";

export { purgeExpiredUploadTickets, requestUpload } from "./evidence/uploads";
export { confirmUpload } from "./evidence/confirmation";
export { listAttachmentsFor, removeAttachment, viewUrl } from "./evidence/records";
// The application never imports the storage layer: whether a store is
// configured, and the origin the content security policy lets the browser
// upload to, reach it through here.
export { isStorageConfigured } from "@mtm/platform/storage";

export {
  assertObjectDeletionsDraining,
  retryPendingObjectDeletions,
} from "./evidence/object-deletions";

export type { MotorcycleRecord, MotorcycleSummary } from "./fleet/motorcycles";
export {
  getMotorcycle,
  listMotorcycles,
  nextMotorcycleNumber,
  selectableMotorcycles,
  upsertMotorcycle,
} from "./fleet/motorcycles";
export type { DriverRecord, DriverSummary } from "./fleet/drivers";
export { getDriver, listDrivers, selectableDrivers, upsertDriver } from "./fleet/drivers";
export { anonymizeDriver } from "./fleet/driver-erasure";
export type { StandDownRecord } from "./fleet/stand-down-records";
export { payableStandDowns, standDownCost } from "./fleet/stand-down-records";
export {
  correctStandDown,
  declareStandDown,
  returnToService,
  voidStandDown,
} from "./fleet/stand-downs";
export type { SuspensionRecord } from "./fleet/suspensions";
export {
  correctSuspension,
  declareSuspension,
  endSuspension,
  voidSuspension,
} from "./fleet/suspensions";
export type { WorkingWeekRecord } from "./fleet/working-weeks";
export { setWorkingWeek, weekInForce, workingWeeks } from "./fleet/working-weeks";
export type { Rider } from "./fleet/assignments";
export { endAssignment, replaceDriver, ridersOn } from "./fleet/assignments";

export type {
  DriverPaperAlert,
  DriverPaperBook,
  DriverPaperRecord,
  DriverPaperState,
} from "./fleet/driver-papers";
export {
  driverPaperAlerts,
  driverPaperBook,
  driverPaperStates,
  listDriverPapers,
  saveDriverPaper,
} from "./fleet/driver-papers";

export type { MotorcyclePaperState, PaperAlert, PaperBook, PaperRecord } from "./fleet/papers";
export { fleetPaperAlerts, listPapers, paperBook, paperStates, savePaper } from "./fleet/papers";

export type { DayStatusRow } from "./documents/day-status";
export { dayStatus } from "./documents/day-status";
export { getRevenue, voidRevenue } from "./documents/revenues";
export { repaymentCollectedWith, takingsCollectedFrom } from "./documents/retention";

export type { ExpenseRecord } from "./documents/expenses";
export {
  expenseTotal,
  expenseTotalsByCategory,
  expenseTotalsByMotorcycle,
  getExpense,
  listExpenses,
  voidExpense,
} from "./documents/expenses";
export { updateExpenseDetails } from "./documents/expense-details";

export type { ContributionRecord } from "./documents/contributions";
export type { PartnerContribution } from "./documents/contributed-capital";
export { contributionPolicy, mayActFor } from "./documents/contribution-policy";
export { contributionsByPartner } from "./documents/contributed-capital";
export {
  getContribution,
  listContributions,
  recordContribution,
  correctContribution,
  voidContribution,
} from "./documents/contributions";

export type { SaleRecord } from "./documents/sales";
export {
  getSale,
  recordMotorcycleSale,
  correctMotorcycleSale,
  salesByMotorcycle,
  voidMotorcycleSale,
} from "./documents/sales";

export type { PayoutRecord } from "./documents/payouts";
export {
  getPayout,
  listPayouts,
  recordPayout,
  correctPayout,
  voidPayout,
} from "./documents/payouts";
export {
  bookBalanceThrough,
  cashCountsOn,
  correctCashCount,
  getCashCount,
  liveCashCount,
  recordCashCount,
  voidCashCount,
} from "./documents/cash-counts";

export type {
  DebtRecord,
  DriverAdvances,
  OpenAdvance,
  OutstandingByType,
  OutstandingList,
  StandingDebt,
} from "./documents/debt-balances";
export {
  debtDue,
  debtHistory,
  getDebt,
  getDebtAccount,
  openAdvancesByDriver,
  outstandingDebtsByType,
} from "./documents/debt-balances";
export { voidDebt } from "./documents/debts";
export { updateDebtDetails } from "./documents/debt-details";
export { writeOffAdvance } from "./documents/advances";
export { getRepayment, voidRepayment } from "./documents/repayments";
export type { CashflowTotals } from "./ledger/balances";
export { accountBalances, cashbookBalances, cashflowTotals } from "./ledger/balances";
export type { JournalEntry } from "./ledger/journal";
export { getLedgerGroup, journal, ledgerLinesOf } from "./ledger/journal";
export { recordAdjustment, voidLedgerGroup } from "./ledger/movements";

export type { TaskRecord } from "./fleet/tasks";
export {
  completeTask,
  createTask,
  getTask,
  listTasks,
  reopenTask,
  taskHistory,
  updateTask,
} from "./fleet/tasks";
export { taskCounts, tasksDue } from "./fleet/tasks-due";

export type { LogEntryView } from "./fleet/logbook";
export { createLogEntry, getLogEntry, listLogEntries, updateLogEntry } from "./fleet/logbook";

export type { HistoryEvent } from "./audit/history";
export { listEntityHistory, liveDocumentId } from "./audit/history";
export type { ActivityEvent } from "./audit/activity";
export type { ActivityScope } from "./audit/activity-scope";
export { listActivity } from "./audit/activity";
export {
  asksForPasswordToRevert,
  eventAsksForPasswordToRevert,
  isRevertible,
  revertChange,
} from "./audit/revert";
export type { AuditEntityType } from "./audit/columns";
export { systemReasonOf } from "./audit/events";
export { UNKNOWN_ACCOUNT, recordExport, recordPageView } from "./audit/access";
// Where a request's origin is read is named once, through
// `@mtm/services/audit-origin`, by the application that serves requests.

export { closePeriod, closingWindow, currentClosing } from "./ledger/closing";

// What the device's queue sends to `/api/sync`, recorded operation by
// operation with the writer each kind belongs to.
export { applySyncBatch } from "./sync/batch";

export { closingPreview } from "./ledger/closing-preview";

export type { PerformanceReport, WeekStripDay } from "./reporting/performance";
export { performanceReport, todayOverview } from "./reporting/performance";
export { catchUpDays, daysToRecord } from "./reporting/days-to-record";
export type { TakingsDay } from "./reporting/takings-detail";
export { takingsDetail } from "./reporting/takings-detail";
export { profitabilityReport } from "./reporting/profitability";
export { motorcycleFigures } from "./reporting/motorcycle-figures";
export { capitalReport } from "./reporting/capital";
export { dashboardSummary, resultBreakdown } from "./reporting/dashboard";

export type { WeekDay, WeekStatement } from "./reporting/week";
export { weekStatement } from "./reporting/week";

export type { MonthStatement, StatementMotorcycle } from "./reporting/statement";
export { monthStatement } from "./reporting/statement";

export { driverPerformance } from "./reporting/driver-performance";
export {
  driverStatement,
  takingsReceipt,
  type DriverStatement,
  type DriverStatementDay,
  type TakingsReceipt,
} from "./reporting/driver-statement";

export type { Dataset } from "./reporting/export";
export { clampExportRange, csvFileName, isDataset, streamCsv } from "./reporting/export";

export { exportPersonalData } from "./identity/personal-data-export";

export { purgeOldNotificationDeliveries } from "./notifications/delivery";
export {
  remindMissingRevenue,
  remindOverdueDebts,
  remindFleetAttention,
} from "./notifications/reminders";
export { remindBilling } from "./notifications/billing-reminders";
export { sendWeeklyDigest } from "./notifications/weekly-digest";
export { digestPreference, setLocalePreference, setWeeklyDigest } from "./identity/preferences";
export {
  closeDatabase,
  recordSchedulerFailure,
  listSchedulableFleets,
  recordSchedulerSuccess,
  schedulerJobStates,
  tryHoldSchedulerLock,
} from "./notifications/scheduler";
export { readiness } from "./ops/health";
export { describeFailure } from "./shared/failures";
export { purgeExpiredSignInAttempts } from "./identity/sign-in-limit";
export type { CredentialRefused } from "./identity/credential-check";
export { signInWithPassword } from "./identity/sign-in";
export {
  accountMfaFactors,
  accountNeedsMfaEnrollment,
  accountRequiresSecondFactor,
  factorsForMfaPending,
  mfaStepAfterPassword,
  openMfaPending,
  purgeExpiredWebAuthnState,
} from "./identity/webauthn";
export {
  beginWebAuthnRegistration,
  finishWebAuthnRegistration,
} from "./identity/webauthn-register";
export {
  beginWebAuthnAuthentication,
  finishWebAuthnAuthentication,
} from "./identity/webauthn-assert";
export { listWebAuthnCredentials, removeWebAuthnCredential } from "./identity/webauthn-credentials";
export { beginTotpEnrollment, finishTotpEnrollment } from "./identity/totp-register";
export { finishTotpAuthentication } from "./identity/totp-assert";
export { getTotpCredential, removeTotpCredential } from "./identity/totp-credentials";
export {
  clearPin,
  forgetDevice,
  forgetTrustedDeviceById,
  listTrustedDevices,
  resolveTrustedDevice,
  setPin,
  touchTrustedDeviceMfa,
  unlockWithPin,
} from "./identity/pin";
export { confirmPassword, isRecentlyReauthenticated, stampSessionReauth } from "./identity/reauth";
export { beginWebAuthnStepUp, finishTotpStepUp, finishWebAuthnStepUp } from "./identity/step-up";
export { publicVapidKey, removePushSubscription, savePushSubscription } from "./notifications/push";
