/**
 * `@mtm/domain/validation`: every input schema shared by the browser, the sync
 * endpoint and the services, one module per feature.
 *
 * The same schema guides offline entry and checks the request on arrival, and
 * everything it refuses with is a catalogue key (`primitives.ts` says how).
 * A rule a writer applies as well is stated once in its feature module and
 * filed here field by field.
 */

export { fieldMessageKeys, idInputSchema } from "./primitives";
export {
  ATTACHMENT_SUBJECT_FIELDS,
  attachmentRequestSchema,
  attachmentSubjectSchema,
  type AttachmentConfirmRequest,
  type AttachmentTicketRequest,
} from "./attachments";
export {
  cashCountInputSchema,
  correctCashCountInputSchema,
  type CashCountInput,
} from "./cash-count";
export {
  correctContributionInputSchema,
  correctPayoutInputSchema,
  correctSaleInputSchema,
  splitCorrection,
} from "./corrections";
export {
  adjustmentInputSchema,
  contributionInputSchema,
  debtDetailsInputSchema,
  debtInputSchema,
  debtWriteOffInputSchema,
  expenseDetailsInputSchema,
  expenseInputSchema,
  payoutInputSchema,
  repaymentInputSchema,
  revenueInputSchema,
  saleInputSchema,
  voidInputSchema,
  type AdjustmentInput,
  type ContributionInput,
  type DebtDetailsInput,
  type DebtInput,
  type DebtWriteOffInput,
  type ExpenseDetailsInput,
  type ExpenseInput,
  type PayoutInput,
  type RepaymentInput,
  type RevenueInput,
  type RevenueWithRetentionInput,
  type RevenueWithTakingsCostInput,
  type SaleInput,
  type TransferInput,
} from "./money";
export {
  correctDriverInputSchema,
  correctMotorcycleInputSchema,
  correctPaperInputSchema,
  correctDriverPaperInputSchema,
  endAssignmentInputSchema,
  newDriverInputSchema,
  newMotorcycleInputSchema,
  paperInputSchema,
  driverPaperInputSchema,
  replacementInputSchema,
  type DriverInput,
  type MotorcycleInput,
  type PaperInput,
  type DriverPaperInput,
} from "./fleet";
export {
  correctStandDownInputSchema,
  correctSuspensionInputSchema,
  endPeriodInputSchema,
  returnToServiceInputSchema,
  standDownInputSchema,
  suspensionInputSchema,
  workingWeekInputSchema,
  type CorrectStandDownInput,
  type CorrectSuspensionInput,
  type EndPeriodInput,
  type MotorcycleTermsInput,
  type ReturnToServiceInput,
  type StandDownInput,
  type SuspensionInput,
  type WorkingWeekInput,
} from "./periods";
export {
  taskInputSchema,
  taskUpdateInputSchema,
  type TaskInput,
  type TaskUpdateInput,
} from "./tasks";
export {
  logEntryInputSchema,
  updateLogEntryInputSchema,
  type LogEntryInput,
  type UpdateLogEntryInput,
} from "./logbook";
export {
  accountInputSchema,
  emailSchema,
  membershipGrantSchema,
  erasureInputSchema,
  localeChoiceSchema,
  managedProfileInputSchema,
  passkeyRemoveSchema,
  totpCodeSchema,
  totpRemoveSchema,
  passwordChangeSchema,
  pinSchema,
  pinSetupSchema,
  profileInputSchema,
  signInSchema,
  usernameSchema,
  type AccountInput,
  type ProfileInput,
} from "./identity";
export {
  activityStartSchema,
  alertWindowsSchema,
  languageAndMailSchema,
  operatingDefaultsSchema,
  operatingStructureSchema,
  periodClosingInputSchema,
  reminderTimesSchema,
  reportThresholdsSchema,
  revertChangeInputSchema,
  type ActivityStartInput,
  type OperatingDefaultsInput,
  type OperatingStructureInput,
} from "./settings";
export {
  fleetChoiceSchema,
  fleetProfileSchema,
  invitationSchema,
  invitedAccountSchema,
  passwordResetRequestSchema,
  productFeedbackSchema,
  passwordResetSchema,
  paymentDeclarationSchema,
  paymentFiguresSchema,
  paymentRefusalSchema,
  platformProfileSchema,
  signupSchema,
  trialExtensionSchema,
} from "./commerce";
export {
  parseQueuedOperation,
  queuedOperationSchema,
  syncBatchSchema,
  type QueuedOperation,
  type QueuedOperationDraft,
} from "./queue";
