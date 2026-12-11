/** Everything the trail can name, each with its columns decided below. */
export type AuditEntityType =
  | "Motorcycle"
  | "MotorcyclePaper"
  | "DriverPaper"
  | "Driver"
  | "Assignment"
  | "Debt"
  | "Expense"
  | "Revenue"
  | "Contribution"
  | "Repayment"
  | "Sale"
  | "Payout"
  | "CashCount"
  | "LedgerGroup"
  | "User"
  | "Fleet"
  | "Operation"
  | "FleetSettings"
  | "Attachment"
  | "PeriodClosing"
  | "Task"
  | "LogEntry"
  | "MotorcycleStandDown"
  | "MotorcycleTerms"
  | "DriverSuspension"
  | "WorkingWeek"
  | "SubscriptionPayment"
  | "Invitation"
  | "PlatformSettings"
  | "Screen";

/**
 * How each column of an audited model reaches the trail.
 *
 *   recorded — the value itself is written into the snapshot.
 *   derived  — only a fact *about* the value is written, because the value is
 *              personal data. The trail can never be edited or deleted, so
 *              anything recorded here survives erasure: writing a driver's
 *              name into an ANONYMIZE event would put it beyond reach of the
 *              erasure that event describes.
 *   omitted  — deliberately absent. Row bookkeeping the event already carries
 *              in `occurredAt`, or a secret that must not be duplicated.
 *
 * A test compares each entry against the Prisma model, so a new column cannot
 * reach the schema without someone deciding which of the three it is.
 */
type FieldDisposition = "recorded" | "derived" | "omitted";

export const AUDITED_COLUMNS: Record<AuditEntityType, Record<string, FieldDisposition>> = {
  Motorcycle: {
    fleetId: "recorded",
    id: "recorded",
    number: "recorded",
    make: "recorded",
    model: "recorded",
    plate: "recorded",
    status: "recorded",
    acquiredOn: "recorded",
    enteredServiceOn: "recorded",
    leftServiceOn: "recorded",
    purchasePrice: "recorded",
    recoveredBeforeBooks: "recorded",
    contributedById: "recorded",
    notes: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  /** A motorcycle off the road: dates, a cause and the manager's note, all plain fact. */
  MotorcycleStandDown: {
    fleetId: "recorded",
    id: "recorded",
    motorcycleId: "recorded",
    startsOn: "recorded",
    endsOn: "recorded",
    reason: "recorded",
    notes: "recorded",
    createdById: "recorded",
    voidedAt: "recorded",
    voidedById: "recorded",
    voidReason: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  MotorcycleTerms: {
    fleetId: "recorded",
    id: "recorded",
    motorcycleId: "recorded",
    startsOn: "recorded",
    dailyTarget: "recorded",
    maintenanceShare: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  WorkingWeek: {
    fleetId: "recorded",
    id: "recorded",
    startsOn: "recorded",
    monday: "recorded",
    tuesday: "recorded",
    wednesday: "recorded",
    thursday: "recorded",
    friday: "recorded",
    saturday: "recorded",
    sunday: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  /** A paper names a policy, never a person: every column is plain fact. */
  MotorcyclePaper: {
    fleetId: "recorded",
    id: "recorded",
    motorcycleId: "recorded",
    kind: "recorded",
    label: "recorded",
    issuedOn: "recorded",
    expiresOn: "recorded",
    reference: "recorded",
    notes: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  DriverPaper: {
    fleetId: "recorded",
    id: "recorded",
    driverId: "recorded",
    kind: "recorded",
    label: "recorded",
    issuedOn: "recorded",
    expiresOn: "recorded",
    reference: "recorded",
    notes: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  Driver: {
    fleetId: "recorded",
    id: "recorded",
    // A driver is a person. The name, the phone and free-text notes about them
    // are what `anonymizeDriver` exists to remove.
    name: "derived",
    phone: "derived",
    notes: "derived",
    status: "recorded",
    joinedOn: "recorded",
    leftOn: "recorded",
    anonymizedAt: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  /** Why a driver was kept off duty is about a person: only whether a note was there. */
  DriverSuspension: {
    fleetId: "recorded",
    id: "recorded",
    driverId: "recorded",
    startsOn: "recorded",
    endsOn: "recorded",
    notes: "derived",
    createdById: "recorded",
    voidedAt: "recorded",
    voidedById: "recorded",
    voidReason: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  Assignment: {
    fleetId: "recorded",
    id: "recorded",
    motorcycleId: "recorded",
    driverId: "recorded",
    startsOn: "recorded",
    endsOn: "recorded",
    notes: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  Debt: {
    fleetId: "recorded",
    id: "recorded",
    type: "recorded",
    counterparty: "recorded",
    driverId: "recorded",
    initialAmount: "recorded",
    contractedOn: "recorded",
    dueOn: "recorded",
    description: "recorded",
    lineageId: "recorded",
    correctsId: "recorded",
    clientMutationId: "omitted",
    createdById: "omitted",
    voidedAt: "recorded",
    voidedById: "recorded",
    voidReason: "recorded",
    // A write-off is an UPDATE of these three and nothing else; reverting it
    // on the trail clears them, and reverting that puts them back.
    writtenOffAt: "recorded",
    writtenOffById: "recorded",
    writeOffReason: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  /**
   * Text fields may still change via UPDATE. Money facts are frozen by a
   * trigger and historised by the ledger; CORRECT audits still snapshot them.
   */
  Expense: {
    fleetId: "recorded",
    id: "recorded",
    supplier: "recorded",
    description: "recorded",
    date: "recorded",
    category: "recorded",
    amount: "recorded",
    account: "recorded",
    motorcycleId: "recorded",
    standDownId: "recorded",
    debtId: "recorded",
    settledWithRevenueId: "recorded",
    lineageId: "recorded",
    correctsId: "recorded",
    clientMutationId: "omitted",
    createdById: "omitted",
    voidedAt: "recorded",
    voidedById: "recorded",
    voidReason: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  Revenue: {
    fleetId: "recorded",
    id: "recorded",
    date: "recorded",
    motorcycleId: "recorded",
    driverId: "recorded",
    amount: "recorded",
    type: "recorded",
    reason: "recorded",
    target: "recorded",
    cashShare: "recorded",
    maintenanceShare: "recorded",
    note: "recorded",
    arrearsDebtId: "recorded",
    lineageId: "recorded",
    correctsId: "recorded",
    clientMutationId: "omitted",
    createdById: "omitted",
    voidedAt: "recorded",
    voidedById: "recorded",
    voidReason: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  Contribution: {
    fleetId: "recorded",
    id: "recorded",
    date: "recorded",
    partnerId: "recorded",
    amount: "recorded",
    reference: "recorded",
    purpose: "recorded",
    lineageId: "recorded",
    correctsId: "recorded",
    clientMutationId: "omitted",
    createdById: "omitted",
    voidedAt: "recorded",
    voidedById: "recorded",
    voidReason: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  Repayment: {
    fleetId: "recorded",
    id: "recorded",
    debtId: "recorded",
    date: "recorded",
    amount: "recorded",
    account: "recorded",
    note: "recorded",
    lineageId: "recorded",
    correctsId: "recorded",
    clientMutationId: "omitted",
    createdById: "omitted",
    voidedAt: "recorded",
    voidedById: "recorded",
    voidReason: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  /** Prisma model `MotorcycleSale`; the trail names it `Sale`. */
  Sale: {
    fleetId: "recorded",
    id: "recorded",
    motorcycleId: "recorded",
    date: "recorded",
    amount: "recorded",
    account: "recorded",
    note: "recorded",
    lineageId: "recorded",
    correctsId: "recorded",
    clientMutationId: "omitted",
    createdById: "omitted",
    voidedAt: "recorded",
    voidedById: "recorded",
    voidReason: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  Payout: {
    fleetId: "recorded",
    id: "recorded",
    date: "recorded",
    partnerId: "recorded",
    amount: "recorded",
    account: "recorded",
    reference: "recorded",
    note: "recorded",
    lineageId: "recorded",
    correctsId: "recorded",
    clientMutationId: "omitted",
    createdById: "omitted",
    voidedAt: "recorded",
    voidedById: "recorded",
    voidReason: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  /** A count of the drawer: the figures are the record, the mutation id is not. */
  CashCount: {
    fleetId: "recorded",
    id: "recorded",
    date: "recorded",
    account: "recorded",
    countedAmount: "recorded",
    bookBalance: "recorded",
    variance: "recorded",
    note: "recorded",
    lineageId: "recorded",
    correctsId: "recorded",
    clientMutationId: "omitted",
    createdById: "omitted",
    voidedAt: "recorded",
    voidedById: "recorded",
    voidReason: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  /**
   * Transfers and adjustments have no source row — the ledger `groupId` is the
   * lineage. Columns here are the facts a VOID / CORRECT audit carries.
   */
  LedgerGroup: {
    groupId: "recorded",
    kind: "recorded",
    account: "recorded",
    amount: "recorded",
    date: "recorded",
    note: "recorded",
  },
  User: {
    id: "recorded",
    isActive: "recorded",
    locale: "recorded",
    erasedAt: "recorded",
    // Whether a temporary password is outstanding: a fact, not a secret.
    mustChangePassword: "recorded",
    // Whether the weekly digest is sent: a preference its holder sets.
    weeklyDigest: "recorded",
    // When the address was proved. A fact, not the address itself.
    emailVerifiedAt: "recorded",
    temporaryPasswordExpiresAt: "recorded",
    // Identifiers `eraseAccountPersonalData` exists to remove.
    name: "derived",
    username: "derived",
    email: "derived",
    // Secrets. A hash in an append-only table is a hash that outlives the
    // rotation meant to retire it.
    passwordHash: "derived",
    pinHash: "derived",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  Operation: {
    fleetId: "recorded",
    timeZone: "recorded",
    currencyCode: "recorded",
    minorUnitExponent: "recorded",
    defaultDailyTarget: "recorded",
    defaultMaintenanceShare: "recorded",
    foreignCurrencyCode: "recorded",
    foreignMinorUnitExponent: "recorded",
    pegScaled: "recorded",
    activityStartsOn: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  /** Trial, plan and paid-through: what the operator activates by transfer. */
  Fleet: {
    id: "recorded",
    name: "recorded",
    reference: "recorded",
    // How the platform reaches the owner: personal, like a driver's telephone.
    contactPhone: "derived",
    // Buyer postal address on invoices: personal / business seat.
    billingAddress: "derived",
    termsAcceptedAt: "recorded",
    status: "recorded",
    trialEndsAt: "recorded",
    paidThroughOn: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  /** What a fleet paid: figures, dates and who decided, nothing personal but the payer's reference. */
  SubscriptionPayment: {
    id: "recorded",
    fleetId: "recorded",
    status: "recorded",
    method: "recorded",
    amount: "recorded",
    currencyCode: "recorded",
    months: "recorded",
    plan: "recorded",
    paidOn: "recorded",
    // A mobile-money transaction id can name the payer's line.
    payerReference: "derived",
    coversFrom: "recorded",
    coversThrough: "recorded",
    receiptNumber: "recorded",
    creditNoteNumber: "recorded",
    declaredById: "recorded",
    decidedById: "recorded",
    decidedAt: "recorded",
    note: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  /** A link handed out: the role it offered and what became of it, never the token. */
  Invitation: {
    id: "recorded",
    fleetId: "recorded",
    role: "recorded",
    tokenHash: "omitted",
    createdById: "recorded",
    expiresAt: "recorded",
    acceptedAt: "recorded",
    acceptedById: "recorded",
    revokedAt: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  /** Whether every account must hold a second factor. One row, no personal data. */
  /** The platform's rule and its coordinates: every fleet reads them, none of them is personal. */
  PlatformSettings: {
    id: "recorded",
    requireMfa: "recorded",
    paymentMobileMoney: "recorded",
    paymentIban: "recorded",
    paymentAccountName: "recorded",
    paymentInstructions: "recorded",
    supportEmail: "recorded",
    supportWhatsapp: "recorded",
    notifyEmail: "recorded",
    legalName: "recorded",
    legalAddress: "recorded",
    legalEmail: "recorded",
    legalForm: "recorded",
    legalSiret: "recorded",
    legalRcs: "recorded",
    legalVatNumber: "recorded",
    vatRegime: "recorded",
    vatRatePercent: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  /** What a manager tunes: figures and names, nothing personal. */
  FleetSettings: {
    fleetId: "recorded",
    missingRevenueRemindAt: "recorded",
    overdueDebtsRemindAt: "recorded",
    fleetAttentionRemindAt: "recorded",
    remindersFrom: "recorded",
    earlierMissingRevenueRemindAt: "recorded",
    earlierOverdueDebtsRemindAt: "recorded",
    earlierFleetAttentionRemindAt: "recorded",
    paperWarningDays: "recorded",
    expectedPaperKinds: "recorded",
    expectedDriverPaperKinds: "recorded",
    taskSoonDays: "recorded",
    debtSoonDays: "recorded",
    catchUpDays: "recorded",
    repairBillDays: "recorded",
    targetMetRate: "recorded",
    completenessGoodFrom: "recorded",
    completenessFairFrom: "recorded",
    completenessPoorFrom: "recorded",
    paybackHorizonWeeks: "recorded",
    confirmTakingsFromRate: "recorded",
    defaultLocale: "recorded",
    mailSenderName: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  Attachment: {
    fleetId: "recorded",
    id: "recorded",
    bucket: "recorded",
    // Dated and random, never the uploaded file name — safe to keep.
    objectKey: "recorded",
    // The key the browser uploaded to before the copy; dated and random too.
    uploadKey: "recorded",
    contentType: "recorded",
    sizeBytes: "recorded",
    capturedOn: "recorded",
    expenseId: "recorded",
    revenueId: "recorded",
    contributionId: "recorded",
    motorcycleId: "recorded",
    driverId: "recorded",
    logEntryId: "recorded",
    uploadedById: "recorded",
    clientMutationId: "recorded",
    // What the file was called on the device. Attachments are removed as part
    // of anonymising a driver, and a licence scan is often named after them.
    fileName: "derived",
    caption: "derived",
    createdAt: "omitted",
  },
  PeriodClosing: {
    fleetId: "recorded",
    id: "recorded",
    closedThrough: "recorded",
    note: "recorded",
    closedById: "recorded",
    closedAt: "omitted",
  },
  /**
   * A to-do item. Its title and notes are what the manager typed about a job,
   * as an expense's description is; a driver named in them is named the way a
   * supplier is, in the manager's own words, not from the driver's row.
   */
  Task: {
    fleetId: "recorded",
    id: "recorded",
    title: "recorded",
    notes: "recorded",
    motorcycleId: "recorded",
    driverId: "recorded",
    dueOn: "recorded",
    recurrence: "recorded",
    status: "recorded",
    completedAt: "recorded",
    completedById: "recorded",
    previousId: "recorded",
    paperId: "recorded",
    driverPaperId: "recorded",
    standDownId: "recorded",
    automatic: "recorded",
    createdById: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  /**
   * The note is the record: what was written, and every wording it had
   * before, is what the trail exists to keep. A person's identity lives on
   * the driver row and is what anonymising removes; a note about them is the
   * fleet's account of a day and stays, as an expense's description does.
   */
  LogEntry: {
    fleetId: "recorded",
    id: "recorded",
    day: "recorded",
    kind: "recorded",
    text: "recorded",
    motorcycleId: "recorded",
    driverId: "recorded",
    createdById: "recorded",
    createdAt: "omitted",
    updatedAt: "omitted",
  },
  /**
   * A screen that is not one fiche: the dashboard, a day, an export of the
   * books. The path is the record. It names no person beyond the actor.
   */
  Screen: {
    path: "recorded",
  },
};
