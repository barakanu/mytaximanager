-- MyTaxiManager — the baseline schema (ADR 2026-09-26, one baseline migration).
--
-- Two halves. The first is Prisma's DDL for prisma/schema.prisma — types,
-- tables, Prisma-declared indexes, foreign keys — regenerated with
--   prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script
-- The second, under "Guarantees", is everything Prisma cannot express and the
-- tests in packages/services/tests/guarantees hold: CHECKs, partial and
-- expression indexes, the EXCLUDE, every function and trigger, the locales.
--
-- Never edit this folder once it has been applied anywhere. The schema changes
-- through `prisma migrate dev`, one new folder per change, each with its test.

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('MANAGER', 'MANAGER_PARTNER', 'PARTNER');

-- CreateEnum
CREATE TYPE "MotorcycleStatus" AS ENUM ('ACTIVE', 'IN_REPAIR', 'GROUNDED', 'SOLD');

-- CreateEnum
CREATE TYPE "DriverStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'LEFT');

-- CreateEnum
CREATE TYPE "RevenueType" AS ENUM ('FULL_DAY', 'HALF_DAY', 'PARTIAL', 'NONE');

-- CreateEnum
CREATE TYPE "ShortfallReason" AS ENUM ('RAIN', 'BREAKDOWN', 'MAINTENANCE', 'FUEL_SHORTAGE', 'DRIVER_ABSENT', 'NO_DRIVER', 'GRANTED_DAY', 'PUBLIC_HOLIDAY', 'INCIDENT', 'OTHER');

-- CreateEnum
CREATE TYPE "ExpenseCategory" AS ENUM ('ACQUISITION', 'REPAIR', 'PARTS', 'MAINTENANCE', 'ADMINISTRATIVE', 'INSURANCE', 'FUEL', 'EQUIPMENT', 'LABOUR', 'DRIVER_ADVANCE', 'EXCEPTIONAL', 'OTHER');

-- CreateEnum
CREATE TYPE "Account" AS ENUM ('CASH', 'MAINTENANCE_FUND');

-- CreateEnum
CREATE TYPE "DebtType" AS ENUM ('SUPPLIER', 'DRIVER_LOAN');

-- CreateEnum
CREATE TYPE "LedgerEntryKind" AS ENUM ('REVENUE', 'EXPENSE', 'CONTRIBUTION', 'REPAYMENT', 'LOAN', 'TRANSFER', 'ADJUSTMENT', 'REVERSAL', 'SALE', 'PAYOUT');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "username" TEXT,
    "email" TEXT,
    "name" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "pinHash" TEXT,
    "locale" TEXT NOT NULL DEFAULT 'fr',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "erasedAt" TIMESTAMPTZ(3),
    "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
    "temporaryPasswordExpiresAt" TIMESTAMPTZ(3),
    "weeklyDigest" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scheduler_runs" (
    "jobName" TEXT NOT NULL,
    "lastSucceededAt" TIMESTAMPTZ(3),
    "lastSucceededSlotAt" TIMESTAMPTZ(3),
    "failedSlotAt" TIMESTAMPTZ(3),
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "lastFailedAt" TIMESTAMPTZ(3),
    "nextAttemptAt" TIMESTAMPTZ(3),
    "lastError" TEXT,

    CONSTRAINT "scheduler_runs_pkey" PRIMARY KEY ("jobName")
);

-- CreateTable
CREATE TABLE "notification_deliveries" (
    "jobName" TEXT NOT NULL,
    "forDay" DATE NOT NULL,
    "userId" UUID NOT NULL,
    "channel" TEXT NOT NULL,
    "deliveredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("jobName","forDay","userId")
);

-- CreateTable
CREATE TABLE "locales" (
    "code" TEXT NOT NULL,

    CONSTRAINT "locales_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reauthenticatedAt" TIMESTAMPTZ(3),
    "userAgent" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "connection_events" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "countryCode" CHAR(2),
    "place" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "connection_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trusted_devices" (
    "tokenHash" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "label" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trusted_devices_pkey" PRIMARY KEY ("tokenHash")
);

-- CreateTable
CREATE TABLE "sign_in_attempts" (
    "identityHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL,
    "firstAttemptAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sign_in_attempts_pkey" PRIMARY KEY ("identityHash")
);

-- CreateTable
CREATE TABLE "push_subscriptions" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "motorcycles" (
    "id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "make" TEXT NOT NULL,
    "model" TEXT,
    "plate" TEXT,
    "status" "MotorcycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "acquiredOn" DATE NOT NULL,
    "enteredServiceOn" DATE,
    "leftServiceOn" DATE,
    "purchasePrice" INTEGER NOT NULL,
    "dailyTarget" INTEGER NOT NULL,
    "maintenanceShare" INTEGER NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "motorcycles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "motorcycle_papers" (
    "id" UUID NOT NULL,
    "motorcycleId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "label" TEXT,
    "issuedOn" DATE,
    "expiresOn" DATE,
    "reference" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "motorcycle_papers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "drivers" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "hasLicence" BOOLEAN NOT NULL DEFAULT false,
    "status" "DriverStatus" NOT NULL DEFAULT 'ACTIVE',
    "joinedOn" DATE NOT NULL,
    "leftOn" DATE,
    "notes" TEXT,
    "anonymizedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "drivers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "log_entries" (
    "id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "motorcycleId" UUID,
    "driverId" UUID,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "log_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assignments" (
    "id" UUID NOT NULL,
    "motorcycleId" UUID NOT NULL,
    "driverId" UUID NOT NULL,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE,
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "revenues" (
    "id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "motorcycleId" UUID NOT NULL,
    "driverId" UUID,
    "amount" INTEGER NOT NULL,
    "type" "RevenueType" NOT NULL,
    "reason" "ShortfallReason",
    "target" INTEGER NOT NULL,
    "cashShare" INTEGER NOT NULL,
    "maintenanceShare" INTEGER NOT NULL,
    "note" TEXT,
    "lineageId" UUID NOT NULL,
    "correctsId" UUID,
    "clientMutationId" UUID NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMPTZ(3),
    "voidedById" UUID,
    "voidReason" TEXT,

    CONSTRAINT "revenues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expenses" (
    "id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "category" "ExpenseCategory" NOT NULL,
    "amount" INTEGER NOT NULL,
    "account" "Account" NOT NULL DEFAULT 'CASH',
    "motorcycleId" UUID,
    "description" TEXT NOT NULL,
    "supplier" TEXT,
    "lineageId" UUID NOT NULL,
    "correctsId" UUID,
    "clientMutationId" UUID NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMPTZ(3),
    "voidedById" UUID,
    "voidReason" TEXT,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contributions" (
    "id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "partnerId" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "reference" TEXT,
    "purpose" TEXT,
    "lineageId" UUID NOT NULL,
    "correctsId" UUID,
    "clientMutationId" UUID NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMPTZ(3),
    "voidedById" UUID,
    "voidReason" TEXT,

    CONSTRAINT "contributions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contribution_transfers" (
    "id" UUID NOT NULL,
    "contributionId" UUID NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "fees" INTEGER NOT NULL DEFAULT 0,
    "minorUnitExponent" INTEGER NOT NULL,

    CONSTRAINT "contribution_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "debts" (
    "id" UUID NOT NULL,
    "type" "DebtType" NOT NULL,
    "counterparty" TEXT,
    "driverId" UUID,
    "initialAmount" INTEGER NOT NULL,
    "contractedOn" DATE NOT NULL,
    "dueOn" DATE,
    "description" TEXT,
    "lineageId" UUID NOT NULL,
    "correctsId" UUID,
    "clientMutationId" UUID NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMPTZ(3),
    "voidedById" UUID,
    "voidReason" TEXT,

    CONSTRAINT "debts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "repayments" (
    "id" UUID NOT NULL,
    "debtId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "amount" INTEGER NOT NULL,
    "account" "Account" NOT NULL DEFAULT 'CASH',
    "note" TEXT,
    "lineageId" UUID NOT NULL,
    "correctsId" UUID,
    "clientMutationId" UUID NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMPTZ(3),
    "voidedById" UUID,
    "voidReason" TEXT,

    CONSTRAINT "repayments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entries" (
    "id" UUID NOT NULL,
    "account" "Account" NOT NULL,
    "amount" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "occurredOn" DATE,
    "kind" "LedgerEntryKind" NOT NULL,
    "note" TEXT,
    "groupId" UUID,
    "revenueId" UUID,
    "expenseId" UUID,
    "contributionId" UUID,
    "repaymentId" UUID,
    "debtId" UUID,
    "saleId" UUID,
    "payoutId" UUID,
    "reversesId" UUID,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attachments" (
    "id" UUID NOT NULL,
    "bucket" TEXT NOT NULL,
    "objectKey" TEXT NOT NULL,
    "uploadKey" TEXT,
    "contentType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "capturedOn" DATE NOT NULL,
    "fileName" TEXT,
    "caption" TEXT,
    "expenseId" UUID,
    "revenueId" UUID,
    "contributionId" UUID,
    "motorcycleId" UUID,
    "driverId" UUID,
    "logEntryId" UUID,
    "uploadedById" UUID,
    "clientMutationId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "upload_tickets" (
    "objectKey" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "upload_tickets_pkey" PRIMARY KEY ("objectKey")
);

-- CreateTable
CREATE TABLE "pending_object_deletions" (
    "objectKey" TEXT NOT NULL,
    "bucket" TEXT,
    "reason" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pending_object_deletions_pkey" PRIMARY KEY ("objectKey")
);

-- CreateTable
CREATE TABLE "operations" (
    "id" TEXT NOT NULL,
    "timeZone" TEXT NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "minorUnitExponent" INTEGER NOT NULL,
    "defaultDailyTarget" INTEGER NOT NULL,
    "defaultMaintenanceShare" INTEGER NOT NULL,
    "foreignCurrencyCode" TEXT,
    "foreignMinorUnitExponent" INTEGER,
    "pegScaled" BIGINT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operation_working_days" (
    "operationId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,

    CONSTRAINT "operation_working_days_pkey" PRIMARY KEY ("operationId","weekday")
);

-- CreateTable
CREATE TABLE "audit_events" (
    "id" UUID NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorId" UUID,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "reason" TEXT,
    "lineageId" TEXT,
    "before" JSONB,
    "after" JSONB,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "period_closings" (
    "id" UUID NOT NULL,
    "closedThrough" DATE NOT NULL,
    "note" TEXT,
    "closedById" UUID,
    "closedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "period_closings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "motorcycle_sales" (
    "id" UUID NOT NULL,
    "motorcycleId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "amount" INTEGER NOT NULL,
    "account" "Account" NOT NULL DEFAULT 'CASH',
    "note" TEXT,
    "lineageId" UUID NOT NULL,
    "correctsId" UUID,
    "clientMutationId" UUID NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMPTZ(3),
    "voidedById" UUID,
    "voidReason" TEXT,

    CONSTRAINT "motorcycle_sales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payouts" (
    "id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "partnerId" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "account" "Account" NOT NULL DEFAULT 'CASH',
    "reference" TEXT,
    "note" TEXT,
    "lineageId" UUID NOT NULL,
    "correctsId" UUID,
    "clientMutationId" UUID NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMPTZ(3),
    "voidedById" UUID,
    "voidReason" TEXT,

    CONSTRAINT "payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tasks" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "notes" TEXT,
    "motorcycleId" UUID,
    "driverId" UUID,
    "dueOn" DATE,
    "recurrence" TEXT NOT NULL DEFAULT 'NONE',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "completedAt" TIMESTAMPTZ(3),
    "completedById" UUID,
    "previousId" UUID,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "notification_deliveries_userId_idx" ON "notification_deliveries"("userId");

-- CreateIndex
CREATE INDEX "notification_deliveries_deliveredAt_idx" ON "notification_deliveries"("deliveredAt");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_tokenHash_key" ON "sessions"("tokenHash");

-- CreateIndex
CREATE INDEX "sessions_userId_idx" ON "sessions"("userId");

-- CreateIndex
CREATE INDEX "sessions_expiresAt_idx" ON "sessions"("expiresAt");

-- CreateIndex
CREATE INDEX "connection_events_userId_occurredAt_idx" ON "connection_events"("userId", "occurredAt" DESC);

-- CreateIndex
CREATE INDEX "trusted_devices_userId_idx" ON "trusted_devices"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "push_subscriptions_endpoint_key" ON "push_subscriptions"("endpoint");

-- CreateIndex
CREATE INDEX "push_subscriptions_userId_idx" ON "push_subscriptions"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "motorcycles_number_key" ON "motorcycles"("number");

-- CreateIndex
CREATE INDEX "motorcycles_status_idx" ON "motorcycles"("status");

-- CreateIndex
CREATE INDEX "motorcycle_papers_motorcycleId_kind_idx" ON "motorcycle_papers"("motorcycleId", "kind");

-- CreateIndex
CREATE INDEX "motorcycle_papers_expiresOn_idx" ON "motorcycle_papers"("expiresOn");

-- CreateIndex
CREATE INDEX "drivers_status_idx" ON "drivers"("status");

-- CreateIndex
CREATE INDEX "log_entries_day_idx" ON "log_entries"("day");

-- CreateIndex
CREATE INDEX "log_entries_motorcycleId_day_idx" ON "log_entries"("motorcycleId", "day");

-- CreateIndex
CREATE INDEX "log_entries_driverId_day_idx" ON "log_entries"("driverId", "day");

-- CreateIndex
CREATE INDEX "assignments_motorcycleId_startsOn_idx" ON "assignments"("motorcycleId", "startsOn");

-- CreateIndex
CREATE INDEX "assignments_driverId_startsOn_idx" ON "assignments"("driverId", "startsOn");

-- CreateIndex
CREATE UNIQUE INDEX "revenues_clientMutationId_key" ON "revenues"("clientMutationId");

-- CreateIndex
CREATE INDEX "revenues_date_idx" ON "revenues"("date");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_clientMutationId_key" ON "expenses"("clientMutationId");

-- CreateIndex
CREATE INDEX "expenses_date_idx" ON "expenses"("date");

-- CreateIndex
CREATE UNIQUE INDEX "contributions_clientMutationId_key" ON "contributions"("clientMutationId");

-- CreateIndex
CREATE INDEX "contributions_date_idx" ON "contributions"("date");

-- CreateIndex
CREATE INDEX "contributions_partnerId_idx" ON "contributions"("partnerId");

-- CreateIndex
CREATE UNIQUE INDEX "contribution_transfers_contributionId_key" ON "contribution_transfers"("contributionId");

-- CreateIndex
CREATE UNIQUE INDEX "debts_clientMutationId_key" ON "debts"("clientMutationId");

-- CreateIndex
CREATE INDEX "debts_type_idx" ON "debts"("type");

-- CreateIndex
CREATE INDEX "debts_dueOn_idx" ON "debts"("dueOn");

-- CreateIndex
CREATE UNIQUE INDEX "repayments_clientMutationId_key" ON "repayments"("clientMutationId");

-- CreateIndex
CREATE INDEX "repayments_debtId_idx" ON "repayments"("debtId");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_entries_reversesId_key" ON "ledger_entries"("reversesId");

-- CreateIndex
CREATE INDEX "ledger_entries_account_date_idx" ON "ledger_entries"("account", "date");

-- CreateIndex
CREATE INDEX "ledger_entries_journal_idx" ON "ledger_entries"("date" DESC, "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "attachments_objectKey_key" ON "attachments"("objectKey");

-- CreateIndex
CREATE UNIQUE INDEX "attachments_uploadKey_key" ON "attachments"("uploadKey");

-- CreateIndex
CREATE UNIQUE INDEX "attachments_clientMutationId_key" ON "attachments"("clientMutationId");

-- CreateIndex
CREATE INDEX "attachments_expenseId_idx" ON "attachments"("expenseId");

-- CreateIndex
CREATE INDEX "attachments_revenueId_idx" ON "attachments"("revenueId");

-- CreateIndex
CREATE INDEX "attachments_contributionId_idx" ON "attachments"("contributionId");

-- CreateIndex
CREATE INDEX "attachments_motorcycleId_idx" ON "attachments"("motorcycleId");

-- CreateIndex
CREATE INDEX "attachments_driverId_idx" ON "attachments"("driverId");

-- CreateIndex
CREATE INDEX "attachments_logEntryId_idx" ON "attachments"("logEntryId");

-- CreateIndex
CREATE INDEX "upload_tickets_expiresAt_idx" ON "upload_tickets"("expiresAt");

-- CreateIndex
CREATE INDEX "pending_object_deletions_nextAttemptAt_idx" ON "pending_object_deletions"("nextAttemptAt");

-- CreateIndex
CREATE INDEX "audit_events_entityType_entityId_idx" ON "audit_events"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "audit_events_entityType_lineageId_idx" ON "audit_events"("entityType", "lineageId");

-- CreateIndex
CREATE UNIQUE INDEX "period_closings_closedThrough_key" ON "period_closings"("closedThrough");

-- CreateIndex
CREATE UNIQUE INDEX "motorcycle_sales_clientMutationId_key" ON "motorcycle_sales"("clientMutationId");

-- CreateIndex
CREATE INDEX "motorcycle_sales_motorcycleId_idx" ON "motorcycle_sales"("motorcycleId");

-- CreateIndex
CREATE INDEX "motorcycle_sales_date_idx" ON "motorcycle_sales"("date");

-- CreateIndex
CREATE UNIQUE INDEX "payouts_clientMutationId_key" ON "payouts"("clientMutationId");

-- CreateIndex
CREATE INDEX "payouts_date_idx" ON "payouts"("date");

-- CreateIndex
CREATE INDEX "payouts_partnerId_idx" ON "payouts"("partnerId");

-- CreateIndex
CREATE INDEX "tasks_status_dueOn_idx" ON "tasks"("status", "dueOn");

-- CreateIndex
CREATE INDEX "tasks_motorcycleId_idx" ON "tasks"("motorcycleId");

-- CreateIndex
CREATE INDEX "tasks_driverId_idx" ON "tasks"("driverId");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_locale_fkey" FOREIGN KEY ("locale") REFERENCES "locales"("code") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "connection_events" ADD CONSTRAINT "connection_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "trusted_devices" ADD CONSTRAINT "trusted_devices_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "motorcycle_papers" ADD CONSTRAINT "motorcycle_papers_motorcycleId_fkey" FOREIGN KEY ("motorcycleId") REFERENCES "motorcycles"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "log_entries" ADD CONSTRAINT "log_entries_motorcycleId_fkey" FOREIGN KEY ("motorcycleId") REFERENCES "motorcycles"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "log_entries" ADD CONSTRAINT "log_entries_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "drivers"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "log_entries" ADD CONSTRAINT "log_entries_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_motorcycleId_fkey" FOREIGN KEY ("motorcycleId") REFERENCES "motorcycles"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "drivers"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "revenues" ADD CONSTRAINT "revenues_motorcycleId_fkey" FOREIGN KEY ("motorcycleId") REFERENCES "motorcycles"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "revenues" ADD CONSTRAINT "revenues_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "drivers"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "revenues" ADD CONSTRAINT "revenues_correctsId_fkey" FOREIGN KEY ("correctsId") REFERENCES "revenues"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "revenues" ADD CONSTRAINT "revenues_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "revenues" ADD CONSTRAINT "revenues_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_motorcycleId_fkey" FOREIGN KEY ("motorcycleId") REFERENCES "motorcycles"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_correctsId_fkey" FOREIGN KEY ("correctsId") REFERENCES "expenses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contributions" ADD CONSTRAINT "contributions_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contributions" ADD CONSTRAINT "contributions_correctsId_fkey" FOREIGN KEY ("correctsId") REFERENCES "contributions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contributions" ADD CONSTRAINT "contributions_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contributions" ADD CONSTRAINT "contributions_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contribution_transfers" ADD CONSTRAINT "contribution_transfers_contributionId_fkey" FOREIGN KEY ("contributionId") REFERENCES "contributions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "debts" ADD CONSTRAINT "debts_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "drivers"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "debts" ADD CONSTRAINT "debts_correctsId_fkey" FOREIGN KEY ("correctsId") REFERENCES "debts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "debts" ADD CONSTRAINT "debts_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "debts" ADD CONSTRAINT "debts_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "repayments" ADD CONSTRAINT "repayments_debtId_fkey" FOREIGN KEY ("debtId") REFERENCES "debts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "repayments" ADD CONSTRAINT "repayments_correctsId_fkey" FOREIGN KEY ("correctsId") REFERENCES "repayments"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "repayments" ADD CONSTRAINT "repayments_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "repayments" ADD CONSTRAINT "repayments_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_revenueId_fkey" FOREIGN KEY ("revenueId") REFERENCES "revenues"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "expenses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_contributionId_fkey" FOREIGN KEY ("contributionId") REFERENCES "contributions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_repaymentId_fkey" FOREIGN KEY ("repaymentId") REFERENCES "repayments"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_debtId_fkey" FOREIGN KEY ("debtId") REFERENCES "debts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "motorcycle_sales"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "payouts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_reversesId_fkey" FOREIGN KEY ("reversesId") REFERENCES "ledger_entries"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "expenses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_revenueId_fkey" FOREIGN KEY ("revenueId") REFERENCES "revenues"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_contributionId_fkey" FOREIGN KEY ("contributionId") REFERENCES "contributions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_motorcycleId_fkey" FOREIGN KEY ("motorcycleId") REFERENCES "motorcycles"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "drivers"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_logEntryId_fkey" FOREIGN KEY ("logEntryId") REFERENCES "log_entries"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "upload_tickets" ADD CONSTRAINT "upload_tickets_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "operation_working_days" ADD CONSTRAINT "operation_working_days_operationId_fkey" FOREIGN KEY ("operationId") REFERENCES "operations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "period_closings" ADD CONSTRAINT "period_closings_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "motorcycle_sales" ADD CONSTRAINT "motorcycle_sales_motorcycleId_fkey" FOREIGN KEY ("motorcycleId") REFERENCES "motorcycles"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "motorcycle_sales" ADD CONSTRAINT "motorcycle_sales_correctsId_fkey" FOREIGN KEY ("correctsId") REFERENCES "motorcycle_sales"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "motorcycle_sales" ADD CONSTRAINT "motorcycle_sales_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "motorcycle_sales" ADD CONSTRAINT "motorcycle_sales_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_correctsId_fkey" FOREIGN KEY ("correctsId") REFERENCES "payouts"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_motorcycleId_fkey" FOREIGN KEY ("motorcycleId") REFERENCES "motorcycles"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "drivers"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_completedById_fkey" FOREIGN KEY ("completedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_previousId_fkey" FOREIGN KEY ("previousId") REFERENCES "tasks"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ============================================================================
-- Guarantees: everything Prisma cannot express, in one fixed order — the
-- extension, the CHECK constraints, the partial and expression indexes, the
-- functions (each pinning its search_path), the triggers, the locale rows.
--
-- The tables above are Prisma's DDL for schema.prisma; this half is written
-- by hand and kept by `packages/services/tests/guarantees/*.test.ts`, which
-- try to break every rule here from both roles. A migration that adds a rule
-- adds its test at the same time.
--
-- `operations` is created empty on purpose: a fleet's terms come from
-- `OPERATION` in @mtm/domain through `upsert-terms`, never from SQL.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ---------------------------------------------------------------- Accounts

ALTER TABLE "users"
  ADD CONSTRAINT "users_email_lowercase" CHECK ("email" = lower("email")),
  ADD CONSTRAINT "users_username_lowercase" CHECK ("username" = lower("username")),
  ADD CONSTRAINT "users_have_something_to_sign_in_with" CHECK ("username" IS NOT NULL OR "email" IS NOT NULL),
  ADD CONSTRAINT "users_temporary_password_has_no_pin" CHECK (NOT ("mustChangePassword" AND "pinHash" IS NOT NULL)),
  ADD CONSTRAINT "users_temporary_password_expires" CHECK ("mustChangePassword" = ("temporaryPasswordExpiresAt" IS NOT NULL));

-- Unique whatever the case: sign-in lowercases what is typed.
CREATE UNIQUE INDEX "users_email_lower_key" ON "users" (lower("email"));
CREATE UNIQUE INDEX "users_username_lower_key" ON "users" (lower("username"));

ALTER TABLE "locales"
  ADD CONSTRAINT "locales_code_format" CHECK ("code" ~ '^[a-z]{2}$');

ALTER TABLE "scheduler_runs"
  ADD CONSTRAINT "scheduler_runs_failed_attempts_non_negative" CHECK ("failedAttempts" >= 0),
  ADD CONSTRAINT "scheduler_runs_success_is_whole" CHECK (("lastSucceededAt" IS NULL) = ("lastSucceededSlotAt" IS NULL)),
  ADD CONSTRAINT "scheduler_runs_failure_is_whole" CHECK (
    ("failedAttempts" = 0 AND "failedSlotAt" IS NULL AND "nextAttemptAt" IS NULL)
    OR ("failedAttempts" > 0 AND "failedSlotAt" IS NOT NULL AND "nextAttemptAt" IS NOT NULL)
  );

ALTER TABLE "notification_deliveries"
  ADD CONSTRAINT "notification_deliveries_channel_known" CHECK ("channel" IN ('PUSH', 'EMAIL'));

ALTER TABLE "connection_events"
  ADD CONSTRAINT "connection_events_kind_known" CHECK ("kind" IN ('SIGN_IN', 'UNLOCK')),
  ADD CONSTRAINT "connection_events_country_code_shape" CHECK ("countryCode" IS NULL OR "countryCode" ~ '^[A-Z]{2}$'),
  ADD CONSTRAINT "connection_events_ip_not_blank" CHECK ("ipAddress" IS NULL OR length(btrim("ipAddress")) > 0),
  ADD CONSTRAINT "connection_events_place_not_blank" CHECK ("place" IS NULL OR length(btrim("place")) > 0);

-- ------------------------------------------------------------------- Fleet

ALTER TABLE "motorcycles"
  ADD CONSTRAINT "motorcycles_parameters_are_sane" CHECK (
    "purchasePrice" >= 0 AND "dailyTarget" > 0 AND "maintenanceShare" >= 0 AND "maintenanceShare" < "dailyTarget"
  ),
  ADD CONSTRAINT "motorcycles_lifecycle_is_coherent" CHECK (
    ("enteredServiceOn" IS NULL OR "enteredServiceOn" >= "acquiredOn")
    AND ("leftServiceOn" IS NULL OR "leftServiceOn" >= "acquiredOn")
    AND ("leftServiceOn" IS NULL OR "enteredServiceOn" IS NULL OR "leftServiceOn" >= "enteredServiceOn")
  ),
  ADD CONSTRAINT "motorcycles_sold_has_left_service" CHECK ("status" <> 'SOLD' OR "leftServiceOn" IS NOT NULL);

ALTER TABLE "motorcycle_papers"
  ADD CONSTRAINT "motorcycle_papers_kind_known" CHECK ("kind" IN ('INSURANCE', 'REGISTRATION', 'INSPECTION', 'ROAD_TAX', 'OTHER')),
  ADD CONSTRAINT "motorcycle_papers_label_not_blank" CHECK ("label" IS NULL OR length(btrim("label")) > 0),
  ADD CONSTRAINT "motorcycle_papers_other_is_labelled" CHECK ("kind" <> 'OTHER' OR ("label" IS NOT NULL AND length(btrim("label")) > 0)),
  ADD CONSTRAINT "motorcycle_papers_reference_not_blank" CHECK ("reference" IS NULL OR length(btrim("reference")) > 0),
  ADD CONSTRAINT "motorcycle_papers_term_is_coherent" CHECK ("issuedOn" IS NULL OR "expiresOn" IS NULL OR "issuedOn" <= "expiresOn");

ALTER TABLE "drivers"
  ADD CONSTRAINT "drivers_period_is_coherent" CHECK ("leftOn" IS NULL OR "leftOn" >= "joinedOn");

ALTER TABLE "log_entries"
  ADD CONSTRAINT "log_entries_kind_known" CHECK ("kind" IN ('INCIDENT', 'MAINTENANCE', 'DRIVER', 'ADMIN', 'GENERAL')),
  ADD CONSTRAINT "log_entries_text_says_something" CHECK (length(btrim("text")) > 0 AND char_length("text") <= 2000);

ALTER TABLE "assignments"
  ADD CONSTRAINT "assignments_period_is_coherent" CHECK ("endsOn" IS NULL OR "endsOn" >= "startsOn"),
  -- A motorcycle has one driver at a time: the periods of its assignments
  -- never overlap. An open assignment runs to infinity.
  ADD CONSTRAINT "assignments_do_not_overlap"
    EXCLUDE USING gist ("motorcycleId" WITH =, daterange("startsOn", "endsOn", '[]') WITH &&);

ALTER TABLE "tasks"
  ADD CONSTRAINT "tasks_title_not_blank" CHECK (length(btrim("title")) > 0),
  ADD CONSTRAINT "tasks_status_known" CHECK ("status" IN ('OPEN', 'DONE')),
  ADD CONSTRAINT "tasks_recurrence_known" CHECK ("recurrence" IN ('NONE', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY')),
  ADD CONSTRAINT "tasks_done_iff_completed" CHECK (("status" = 'DONE') = ("completedAt" IS NOT NULL)),
  ADD CONSTRAINT "tasks_previous_is_another" CHECK ("previousId" IS NULL OR "previousId" <> "id");

-- --------------------------------------------------------- Money documents
-- Seven tables share one shape: a positive amount, a void that names its
-- author and its reason, one live row per lineage.

ALTER TABLE "revenues"
  ADD CONSTRAINT "revenues_amount_non_negative" CHECK ("amount" >= 0),
  ADD CONSTRAINT "revenues_target_positive" CHECK ("target" > 0),
  ADD CONSTRAINT "revenues_split_adds_up" CHECK ("cashShare" + "maintenanceShare" = "amount" AND "cashShare" >= 0 AND "maintenanceShare" >= 0),
  ADD CONSTRAINT "revenues_none_is_coherent" CHECK (
    ("type" = 'NONE' AND "amount" = 0 AND "reason" IS NOT NULL) OR ("type" <> 'NONE' AND "amount" > 0)
  ),
  ADD CONSTRAINT "revenues_void_has_author" CHECK ("voidedAt" IS NULL OR "voidedById" IS NOT NULL),
  ADD CONSTRAINT "revenues_void_is_explained" CHECK ("voidedAt" IS NULL OR ("voidReason" IS NOT NULL AND length(btrim("voidReason")) > 0));

ALTER TABLE "expenses"
  ADD CONSTRAINT "expenses_amount_positive" CHECK ("amount" > 0),
  ADD CONSTRAINT "expenses_void_has_author" CHECK ("voidedAt" IS NULL OR "voidedById" IS NOT NULL),
  ADD CONSTRAINT "expenses_void_is_explained" CHECK ("voidedAt" IS NULL OR ("voidReason" IS NOT NULL AND length(btrim("voidReason")) > 0));

ALTER TABLE "contributions"
  ADD CONSTRAINT "contributions_amount_positive" CHECK ("amount" > 0),
  ADD CONSTRAINT "contributions_void_has_author" CHECK ("voidedAt" IS NULL OR "voidedById" IS NOT NULL),
  ADD CONSTRAINT "contributions_void_is_explained" CHECK ("voidedAt" IS NULL OR ("voidReason" IS NOT NULL AND length(btrim("voidReason")) > 0));

ALTER TABLE "contribution_transfers"
  ADD CONSTRAINT "contribution_transfers_amount_positive" CHECK ("amount" > 0),
  ADD CONSTRAINT "contribution_transfers_fees_non_negative" CHECK ("fees" >= 0),
  ADD CONSTRAINT "contribution_transfers_currency" CHECK ("currencyCode" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "contribution_transfers_exponent" CHECK ("minorUnitExponent" >= 0);

ALTER TABLE "debts"
  ADD CONSTRAINT "debts_amount_positive" CHECK ("initialAmount" > 0),
  -- A supplier balance names who it is owed to; a driver advance names the
  -- driver by id, never by name, so anonymising the driver leaves no copy.
  ADD CONSTRAINT "debts_counterparty_matches_type" CHECK (
    CASE "type"
      WHEN 'SUPPLIER' THEN "counterparty" IS NOT NULL AND btrim("counterparty") <> ''
      WHEN 'DRIVER_LOAN' THEN "counterparty" IS NULL OR "driverId" IS NULL
    END
  ),
  ADD CONSTRAINT "debts_void_has_author" CHECK ("voidedAt" IS NULL OR "voidedById" IS NOT NULL),
  ADD CONSTRAINT "debts_void_is_explained" CHECK ("voidedAt" IS NULL OR ("voidReason" IS NOT NULL AND length(btrim("voidReason")) > 0));

ALTER TABLE "repayments"
  ADD CONSTRAINT "repayments_amount_positive" CHECK ("amount" > 0),
  ADD CONSTRAINT "repayments_void_has_author" CHECK ("voidedAt" IS NULL OR "voidedById" IS NOT NULL),
  ADD CONSTRAINT "repayments_void_is_explained" CHECK ("voidedAt" IS NULL OR ("voidReason" IS NOT NULL AND length(btrim("voidReason")) > 0));

ALTER TABLE "motorcycle_sales"
  ADD CONSTRAINT "motorcycle_sales_amount_positive" CHECK ("amount" > 0),
  ADD CONSTRAINT "motorcycle_sales_void_has_author" CHECK ("voidedAt" IS NULL OR "voidedById" IS NOT NULL),
  ADD CONSTRAINT "motorcycle_sales_void_is_explained" CHECK ("voidedAt" IS NULL OR ("voidReason" IS NOT NULL AND length(btrim("voidReason")) > 0));

ALTER TABLE "payouts"
  ADD CONSTRAINT "payouts_amount_positive" CHECK ("amount" > 0),
  ADD CONSTRAINT "payouts_void_has_author" CHECK ("voidedAt" IS NULL OR "voidedById" IS NOT NULL),
  ADD CONSTRAINT "payouts_void_is_explained" CHECK ("voidedAt" IS NULL OR ("voidReason" IS NOT NULL AND length(btrim("voidReason")) > 0));

-- One live document per lineage: a correction voids its predecessor first.
CREATE UNIQUE INDEX "revenues_one_live_per_lineage" ON "revenues" ("lineageId") WHERE "voidedAt" IS NULL;
CREATE UNIQUE INDEX "expenses_one_live_per_lineage" ON "expenses" ("lineageId") WHERE "voidedAt" IS NULL;
CREATE UNIQUE INDEX "contributions_one_live_per_lineage" ON "contributions" ("lineageId") WHERE "voidedAt" IS NULL;
CREATE UNIQUE INDEX "debts_one_live_per_lineage" ON "debts" ("lineageId") WHERE "voidedAt" IS NULL;
CREATE UNIQUE INDEX "repayments_one_live_per_lineage" ON "repayments" ("lineageId") WHERE "voidedAt" IS NULL;
CREATE UNIQUE INDEX "motorcycle_sales_one_live_per_lineage" ON "motorcycle_sales" ("lineageId") WHERE "voidedAt" IS NULL;
CREATE UNIQUE INDEX "payouts_one_live_per_lineage" ON "payouts" ("lineageId") WHERE "voidedAt" IS NULL;

-- At most one live revenue per motorcycle per day, one live sale per motorcycle.
CREATE UNIQUE INDEX "revenues_one_live_per_motorcycle_day" ON "revenues" ("motorcycleId", "date") WHERE "voidedAt" IS NULL;
CREATE UNIQUE INDEX "motorcycle_sales_one_live_per_motorcycle" ON "motorcycle_sales" ("motorcycleId") WHERE "voidedAt" IS NULL;
-- The expense reports read live rows by motorcycle and day.
CREATE INDEX "expenses_live_moto_date_idx" ON "expenses" ("motorcycleId", "date") WHERE "voidedAt" IS NULL;

-- ------------------------------------------------------------------ Ledger

ALTER TABLE "ledger_entries"
  ADD CONSTRAINT "ledger_entries_amount_non_zero" CHECK ("amount" <> 0),
  ADD CONSTRAINT "ledger_entries_at_most_one_source" CHECK (
    (CASE WHEN "revenueId" IS NULL THEN 0 ELSE 1 END)
    + (CASE WHEN "expenseId" IS NULL THEN 0 ELSE 1 END)
    + (CASE WHEN "contributionId" IS NULL THEN 0 ELSE 1 END)
    + (CASE WHEN "repaymentId" IS NULL THEN 0 ELSE 1 END)
    + (CASE WHEN "debtId" IS NULL THEN 0 ELSE 1 END)
    + (CASE WHEN "saleId" IS NULL THEN 0 ELSE 1 END)
    + (CASE WHEN "payoutId" IS NULL THEN 0 ELSE 1 END) <= 1
  ),
  -- A line posted on a later day than the one it is about says so; one posted
  -- on its own day says nothing.
  ADD CONSTRAINT "ledger_entries_occurred_before_posting" CHECK ("occurredOn" IS NULL OR "occurredOn" < "date"),
  -- Every kind names its source, moves money the way it must, and only a
  -- reversal points back at a line.
  ADD CONSTRAINT "ledger_entries_kind_has_its_shape" CHECK (
    CASE "kind"
      WHEN 'REVENUE' THEN "revenueId" IS NOT NULL AND "amount" > 0 AND "reversesId" IS NULL
      WHEN 'EXPENSE' THEN "expenseId" IS NOT NULL AND "amount" < 0 AND "reversesId" IS NULL
      WHEN 'CONTRIBUTION' THEN "contributionId" IS NOT NULL AND "amount" > 0 AND "reversesId" IS NULL
      WHEN 'REPAYMENT' THEN "repaymentId" IS NOT NULL AND "reversesId" IS NULL
      WHEN 'LOAN' THEN "debtId" IS NOT NULL AND "amount" < 0 AND "reversesId" IS NULL
      WHEN 'SALE' THEN "saleId" IS NOT NULL AND "amount" > 0 AND "reversesId" IS NULL
      WHEN 'PAYOUT' THEN "payoutId" IS NOT NULL AND "amount" < 0 AND "reversesId" IS NULL
      WHEN 'TRANSFER' THEN "groupId" IS NOT NULL AND "reversesId" IS NULL
        AND "revenueId" IS NULL AND "expenseId" IS NULL AND "contributionId" IS NULL
        AND "repaymentId" IS NULL AND "debtId" IS NULL AND "saleId" IS NULL AND "payoutId" IS NULL
      WHEN 'ADJUSTMENT' THEN "groupId" IS NOT NULL AND "reversesId" IS NULL
        AND "revenueId" IS NULL AND "expenseId" IS NULL AND "contributionId" IS NULL
        AND "repaymentId" IS NULL AND "debtId" IS NULL AND "saleId" IS NULL AND "payoutId" IS NULL
        AND "note" IS NOT NULL AND btrim("note") <> ''
      WHEN 'REVERSAL' THEN "reversesId" IS NOT NULL
    END
  );

-- One index per source column, on the lines that carry a value: the journal
-- of a record, and a group's legs.
CREATE INDEX "ledger_entries_revenueId_idx" ON "ledger_entries" ("revenueId") WHERE "revenueId" IS NOT NULL;
CREATE INDEX "ledger_entries_expenseId_idx" ON "ledger_entries" ("expenseId") WHERE "expenseId" IS NOT NULL;
CREATE INDEX "ledger_entries_contributionId_idx" ON "ledger_entries" ("contributionId") WHERE "contributionId" IS NOT NULL;
CREATE INDEX "ledger_entries_repaymentId_idx" ON "ledger_entries" ("repaymentId") WHERE "repaymentId" IS NOT NULL;
CREATE INDEX "ledger_entries_debtId_idx" ON "ledger_entries" ("debtId") WHERE "debtId" IS NOT NULL;
CREATE INDEX "ledger_entries_saleId_idx" ON "ledger_entries" ("saleId") WHERE "saleId" IS NOT NULL;
CREATE INDEX "ledger_entries_payoutId_idx" ON "ledger_entries" ("payoutId") WHERE "payoutId" IS NOT NULL;
CREATE INDEX "ledger_entries_groupId_idx" ON "ledger_entries" ("groupId") WHERE "groupId" IS NOT NULL;
-- A transfer or adjustment has one leg per account.
CREATE UNIQUE INDEX "ledger_entries_one_leg_per_group_account" ON "ledger_entries" ("groupId", "account")
  WHERE "kind" IN ('TRANSFER', 'ADJUSTMENT');

-- ------------------------------------------------------------- Attachments

ALTER TABLE "attachments"
  ADD CONSTRAINT "attachments_document_exactly_one_subject" CHECK (
    (CASE WHEN "expenseId" IS NULL THEN 0 ELSE 1 END)
    + (CASE WHEN "revenueId" IS NULL THEN 0 ELSE 1 END)
    + (CASE WHEN "contributionId" IS NULL THEN 0 ELSE 1 END)
    + (CASE WHEN "motorcycleId" IS NULL THEN 0 ELSE 1 END)
    + (CASE WHEN "driverId" IS NULL THEN 0 ELSE 1 END)
    + (CASE WHEN "logEntryId" IS NULL THEN 0 ELSE 1 END) = 1
  ),
  ADD CONSTRAINT "attachments_size_positive" CHECK ("sizeBytes" > 0);

ALTER TABLE "pending_object_deletions"
  ADD CONSTRAINT "pending_object_deletions_reason_known" CHECK (
    "reason" IN ('ATTACHMENT_REMOVED', 'UPLOAD_EXPIRED', 'UPLOAD_REJECTED', 'UPLOAD_CONSUMED')
  ),
  ADD CONSTRAINT "pending_object_deletions_key_not_empty" CHECK (length("objectKey") > 0),
  ADD CONSTRAINT "pending_object_deletions_attempts_non_negative" CHECK ("attempts" >= 0);

-- --------------------------------------------------------- Operating terms

ALTER TABLE "operations"
  ADD CONSTRAINT "operations_singleton" CHECK ("id" = 'current'),
  ADD CONSTRAINT "operations_currency_code" CHECK ("currencyCode" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "operations_minor_exponent" CHECK ("minorUnitExponent" >= 0),
  ADD CONSTRAINT "operations_daily_target_positive" CHECK ("defaultDailyTarget" > 0),
  ADD CONSTRAINT "operations_maintenance_share" CHECK ("defaultMaintenanceShare" >= 0 AND "defaultMaintenanceShare" < "defaultDailyTarget"),
  ADD CONSTRAINT "operations_peg_all_or_nothing" CHECK (
    ("foreignCurrencyCode" IS NULL AND "foreignMinorUnitExponent" IS NULL AND "pegScaled" IS NULL)
    OR ("foreignCurrencyCode" IS NOT NULL AND "foreignMinorUnitExponent" IS NOT NULL AND "pegScaled" IS NOT NULL
        AND "foreignCurrencyCode" ~ '^[A-Z]{3}$' AND "foreignCurrencyCode" <> "currencyCode"
        AND "foreignMinorUnitExponent" >= 0 AND "pegScaled" > 0)
  );

ALTER TABLE "operation_working_days"
  ADD CONSTRAINT "operation_working_days_weekday" CHECK ("weekday" >= 0 AND "weekday" <= 6);

-- ------------------------------------------------------------- Audit trail

ALTER TABLE "audit_events"
  ADD CONSTRAINT "audit_events_action_not_blank" CHECK (length(btrim("action")) > 0),
  ADD CONSTRAINT "audit_events_entity_not_blank" CHECK (length(btrim("entityType")) > 0 AND length(btrim("entityId")) > 0),
  -- A correction says why and which fiche it belongs to (ADR 2026-09-25).
  ADD CONSTRAINT "audit_events_correction_is_explained" CHECK (
    "action" NOT IN ('VOID', 'CORRECT', 'REVERT') OR ("reason" IS NOT NULL AND btrim("reason") <> '')
  ),
  ADD CONSTRAINT "audit_events_correction_has_lineage" CHECK (
    "action" NOT IN ('VOID', 'CORRECT', 'REVERT') OR "lineageId" IS NOT NULL
  );

-- =================================================================== Functions
-- Every function pins its search_path: one resolving "period_closings"
-- through the caller's path would read whichever table the caller put first.

-- Refuses the row change outright, with the sentence the trigger passes.
-- One function behind every "this row is never changed" trigger.
CREATE FUNCTION "refuse_row_change"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    RAISE EXCEPTION '%', TG_ARGV[0];
END;
$$;

-- TRUNCATE fires no row trigger, so the delete guards never see it. Fixtures
-- that empty a disposable database set the GUC for their transaction.
CREATE FUNCTION "reject_append_only_truncate"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF current_setting('mtm.allow_fixture_truncate', true) = 'on' THEN
    RETURN NULL;
  END IF;
  RAISE EXCEPTION '% cannot be truncated; it is append-only', TG_TABLE_NAME;
END;
$$;

-- Timestamps are the database's: createdAt never moves, updatedAt moves only
-- when the row did.
CREATE FUNCTION "maintain_row_timestamps"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    NEW."createdAt" := OLD."createdAt";
    NEW."updatedAt" := OLD."updatedAt";
    IF NEW IS DISTINCT FROM OLD THEN
        NEW."updatedAt" := now();
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION "freeze_created_at"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    NEW."createdAt" := OLD."createdAt";
    RETURN NEW;
END;
$$;

-- Freezes every column of a money document except the ones the trigger
-- names: the void trio and updatedAt everywhere, plus the free text a table
-- lets a manager fill in afterwards. A column added later is frozen by
-- default.
CREATE FUNCTION "freeze_facts_except"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    mutable text[] := TG_ARGV;
BEGIN
    IF (to_jsonb(NEW) - mutable) IS DISTINCT FROM (to_jsonb(OLD) - mutable) THEN
        RAISE EXCEPTION 'Money facts on a % cannot change; void and reverse instead', TG_TABLE_NAME;
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION "reject_voided_document_mutation"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF OLD."voidedAt" IS NOT NULL THEN
        RAISE EXCEPTION 'A voided record cannot be modified';
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION "reject_record_born_voided"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NEW."voidedAt" IS NOT NULL THEN
        RAISE EXCEPTION 'A new % row is written live and voided afterwards, never voided from the start', TG_TABLE_NAME;
    END IF;
    RETURN NEW;
END;
$$;

-- An original document is its own lineage; a correction carries its
-- predecessor's.
CREATE FUNCTION "money_document_lineage_on_insert"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NEW."correctsId" IS NULL THEN
        NEW."lineageId" := NEW."id";
    ELSIF NEW."lineageId" IS NULL THEN
        RAISE EXCEPTION 'A correction must carry its predecessor''s lineage';
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION "money_document_correction_is_coherent"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $_$
DECLARE
    pred RECORD;
BEGIN
    IF NEW."correctsId" IS NULL THEN
        RETURN NEW;
    END IF;
    EXECUTE format(
        'SELECT "lineageId", "voidedAt" FROM %I WHERE id = $1',
        TG_TABLE_NAME
    ) INTO pred USING NEW."correctsId";
    IF pred IS NULL THEN
        RAISE EXCEPTION 'A correction names an unknown predecessor';
    END IF;
    IF pred."voidedAt" IS NULL THEN
        RAISE EXCEPTION 'A correction must replace a voided document';
    END IF;
    IF pred."lineageId" IS DISTINCT FROM NEW."lineageId" THEN
        RAISE EXCEPTION 'A correction must stay on its predecessor''s lineage';
    END IF;
    RETURN NEW;
END;
$_$;

-- At commit, a new document has been posted for exactly what it moves.
CREATE FUNCTION "check_record_is_posted"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    expected BIGINT;
    posted BIGINT;
BEGIN
    CASE TG_TABLE_NAME
    WHEN 'revenues' THEN
        SELECT r."cashShare" + r."maintenanceShare" INTO expected FROM "revenues" r WHERE r."id" = NEW."id";
        SELECT COALESCE(SUM(l."amount"), 0) INTO posted FROM "ledger_entries" l
         WHERE l."revenueId" = NEW."id" AND l."reversesId" IS NULL;
    WHEN 'expenses' THEN
        SELECT -e."amount" INTO expected FROM "expenses" e WHERE e."id" = NEW."id";
        SELECT COALESCE(SUM(l."amount"), 0) INTO posted FROM "ledger_entries" l
         WHERE l."expenseId" = NEW."id" AND l."reversesId" IS NULL;
    WHEN 'contributions' THEN
        SELECT c."amount" INTO expected FROM "contributions" c WHERE c."id" = NEW."id";
        SELECT COALESCE(SUM(l."amount"), 0) INTO posted FROM "ledger_entries" l
         WHERE l."contributionId" = NEW."id" AND l."reversesId" IS NULL;
    WHEN 'repayments' THEN
        SELECT CASE d."type" WHEN 'DRIVER_LOAN' THEN r."amount" ELSE -r."amount" END INTO expected
          FROM "repayments" r JOIN "debts" d ON d."id" = r."debtId" WHERE r."id" = NEW."id";
        SELECT COALESCE(SUM(l."amount"), 0) INTO posted FROM "ledger_entries" l
         WHERE l."repaymentId" = NEW."id" AND l."reversesId" IS NULL;
    WHEN 'debts' THEN
        SELECT CASE d."type" WHEN 'DRIVER_LOAN' THEN -d."initialAmount" ELSE 0 END INTO expected
          FROM "debts" d WHERE d."id" = NEW."id";
        SELECT COALESCE(SUM(l."amount"), 0) INTO posted FROM "ledger_entries" l
         WHERE l."debtId" = NEW."id" AND l."reversesId" IS NULL;
    WHEN 'motorcycle_sales' THEN
        SELECT s."amount" INTO expected FROM "motorcycle_sales" s WHERE s."id" = NEW."id";
        SELECT COALESCE(SUM(l."amount"), 0) INTO posted FROM "ledger_entries" l
         WHERE l."saleId" = NEW."id" AND l."reversesId" IS NULL;
    WHEN 'payouts' THEN
        SELECT -p."amount" INTO expected FROM "payouts" p WHERE p."id" = NEW."id";
        SELECT COALESCE(SUM(l."amount"), 0) INTO posted FROM "ledger_entries" l
         WHERE l."payoutId" = NEW."id" AND l."reversesId" IS NULL;
    END CASE;

    IF posted IS DISTINCT FROM expected THEN
        RAISE EXCEPTION 'A new % row must be posted to the ledger in the same transaction, for exactly what it moves', TG_TABLE_NAME;
    END IF;
    RETURN NULL;
END;
$$;

-- At commit, a voided document has no line left standing.
CREATE FUNCTION "check_voided_record_is_reversed"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $_$
DECLARE
    standing UUID;
BEGIN
    EXECUTE format(
        'SELECT l."id" FROM "ledger_entries" l
          WHERE l.%I = $1
            AND l."reversesId" IS NULL
            AND NOT EXISTS (SELECT 1 FROM "ledger_entries" r WHERE r."reversesId" = l."id")
          LIMIT 1',
        TG_ARGV[0]
    ) INTO standing USING NEW."id";
    IF standing IS NOT NULL THEN
        RAISE EXCEPTION 'A voided % still has a ledger line that was not reversed', TG_TABLE_NAME;
    END IF;
    RETURN NULL;
END;
$_$;

-- At commit, a reversed line belongs to a document that was voided.
CREATE FUNCTION "check_reversed_record_is_voided"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF (NEW."revenueId" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "revenues" WHERE "id" = NEW."revenueId" AND "voidedAt" IS NOT NULL))
       OR (NEW."expenseId" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "expenses" WHERE "id" = NEW."expenseId" AND "voidedAt" IS NOT NULL))
       OR (NEW."contributionId" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "contributions" WHERE "id" = NEW."contributionId" AND "voidedAt" IS NOT NULL))
       OR (NEW."repaymentId" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "repayments" WHERE "id" = NEW."repaymentId" AND "voidedAt" IS NOT NULL))
       OR (NEW."debtId" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "debts" WHERE "id" = NEW."debtId" AND "voidedAt" IS NOT NULL))
       OR (NEW."saleId" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "motorcycle_sales" WHERE "id" = NEW."saleId" AND "voidedAt" IS NOT NULL))
       OR (NEW."payoutId" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "payouts" WHERE "id" = NEW."payoutId" AND "voidedAt" IS NOT NULL))
    THEN
        RAISE EXCEPTION 'A record''s ledger line can only be reversed by voiding the record';
    END IF;
    RETURN NULL;
END;
$$;

-- A reversal mirrors the line it cancels; a repayment moves cash the way its
-- debt's type says.
CREATE FUNCTION "check_ledger_reversal"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    original "ledger_entries"%ROWTYPE;
BEGIN
    IF NEW."reversesId" IS NULL THEN
        IF NEW."kind" = 'REPAYMENT' THEN
            PERFORM 1
              FROM "repayments" r
              JOIN "debts" d ON d."id" = r."debtId"
             WHERE r."id" = NEW."repaymentId"
               AND ((d."type" = 'SUPPLIER' AND NEW."amount" < 0)
                 OR (d."type" = 'DRIVER_LOAN' AND NEW."amount" > 0));
            IF NOT FOUND THEN
                RAISE EXCEPTION 'A repayment pays cash out on a supplier balance and brings it in on a driver advance';
            END IF;
        END IF;
        RETURN NEW;
    END IF;

    SELECT * INTO original FROM "ledger_entries" WHERE "id" = NEW."reversesId";
    IF original."reversesId" IS NOT NULL THEN
        RAISE EXCEPTION 'A reversal cannot itself be reversed';
    END IF;
    IF original."account" <> NEW."account" THEN
        RAISE EXCEPTION 'A reversal must target the same account as the original entry';
    END IF;
    IF original."amount" + NEW."amount" <> 0 THEN
        RAISE EXCEPTION 'A reversal must carry the exact opposite amount of the original entry';
    END IF;
    IF NEW."date" < original."date" THEN
        RAISE EXCEPTION 'A reversal cannot be dated before the entry it cancels';
    END IF;
    IF NEW."revenueId" IS DISTINCT FROM original."revenueId"
       OR NEW."expenseId" IS DISTINCT FROM original."expenseId"
       OR NEW."contributionId" IS DISTINCT FROM original."contributionId"
       OR NEW."repaymentId" IS DISTINCT FROM original."repaymentId"
       OR NEW."debtId" IS DISTINCT FROM original."debtId"
       OR NEW."saleId" IS DISTINCT FROM original."saleId"
       OR NEW."payoutId" IS DISTINCT FROM original."payoutId"
       OR NEW."groupId" IS DISTINCT FROM original."groupId"
    THEN
        RAISE EXCEPTION 'A reversal documents the same record as the entry it cancels';
    END IF;
    RETURN NEW;
END;
$$;

-- A line carries its record's amount and account, is about its record's own
-- day, is posted once, and never against a voided record.
CREATE FUNCTION "check_ledger_line_matches_its_record"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $_$
DECLARE
    source_column TEXT;
    source_id UUID;
    record_day DATE;
    record_voided TIMESTAMPTZ;
    expected_amount INTEGER;
    expected_account "Account";
    already_posted INTEGER;
BEGIN
    CASE NEW."kind"
    WHEN 'REVENUE' THEN
        source_column := 'revenueId';
        source_id := NEW."revenueId";
        SELECT r."date", r."voidedAt",
               CASE NEW."account" WHEN 'CASH' THEN r."cashShare" ELSE r."maintenanceShare" END,
               NEW."account"
          INTO record_day, record_voided, expected_amount, expected_account
          FROM "revenues" r WHERE r."id" = NEW."revenueId";
    WHEN 'EXPENSE' THEN
        source_column := 'expenseId';
        source_id := NEW."expenseId";
        SELECT e."date", e."voidedAt", -e."amount", e."account"
          INTO record_day, record_voided, expected_amount, expected_account
          FROM "expenses" e WHERE e."id" = NEW."expenseId";
    WHEN 'CONTRIBUTION' THEN
        source_column := 'contributionId';
        source_id := NEW."contributionId";
        SELECT c."date", c."voidedAt", c."amount", 'CASH'::"Account"
          INTO record_day, record_voided, expected_amount, expected_account
          FROM "contributions" c WHERE c."id" = NEW."contributionId";
    WHEN 'REPAYMENT' THEN
        source_column := 'repaymentId';
        source_id := NEW."repaymentId";
        -- A voided debt voids nothing by itself, but it takes no new money.
        SELECT r."date", COALESCE(r."voidedAt", d."voidedAt"),
               CASE d."type" WHEN 'DRIVER_LOAN' THEN r."amount" ELSE -r."amount" END,
               r."account"
          INTO record_day, record_voided, expected_amount, expected_account
          FROM "repayments" r JOIN "debts" d ON d."id" = r."debtId"
         WHERE r."id" = NEW."repaymentId";
    WHEN 'LOAN' THEN
        source_column := 'debtId';
        source_id := NEW."debtId";
        -- Only an advance to a driver pays money out when it is opened; a
        -- supplier balance is a liability and moves no cash until repaid.
        SELECT d."contractedOn", d."voidedAt", -d."initialAmount", NEW."account"
          INTO record_day, record_voided, expected_amount, expected_account
          FROM "debts" d WHERE d."id" = NEW."debtId" AND d."type" = 'DRIVER_LOAN';
        IF NOT FOUND AND NEW."debtId" IS NOT NULL THEN
            RAISE EXCEPTION 'A LOAN line pays out a driver advance, and nothing else';
        END IF;
    WHEN 'SALE' THEN
        source_column := 'saleId';
        source_id := NEW."saleId";
        SELECT s."date", s."voidedAt", s."amount", s."account"
          INTO record_day, record_voided, expected_amount, expected_account
          FROM "motorcycle_sales" s WHERE s."id" = NEW."saleId";
    WHEN 'PAYOUT' THEN
        source_column := 'payoutId';
        source_id := NEW."payoutId";
        SELECT p."date", p."voidedAt", -p."amount", p."account"
          INTO record_day, record_voided, expected_amount, expected_account
          FROM "payouts" p WHERE p."id" = NEW."payoutId";
    ELSE
        RETURN NEW;
    END CASE;

    -- A line naming no record at all is refused by the shape check, by name.
    IF source_id IS NULL THEN
        RETURN NEW;
    END IF;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'A % line documents a record that does not exist', NEW."kind";
    END IF;
    IF record_voided IS NOT NULL THEN
        RAISE EXCEPTION 'A % line cannot be posted against a voided record', NEW."kind";
    END IF;
    IF NEW."amount" <> expected_amount OR NEW."account" <> expected_account THEN
        RAISE EXCEPTION 'A % line carries its record''s amount and account', NEW."kind";
    END IF;
    IF COALESCE(NEW."occurredOn", NEW."date") <> record_day THEN
        RAISE EXCEPTION 'A % line is about its record''s own day', NEW."kind";
    END IF;

    EXECUTE format(
        'SELECT 1 FROM "ledger_entries"
          WHERE %I = $1 AND "kind" = $2 AND "reversesId" IS NULL AND ($3 OR "account" = $4)
          LIMIT 1',
        source_column
    ) USING source_id, NEW."kind", NEW."kind" <> 'REVENUE', NEW."account";
    GET DIAGNOSTICS already_posted = ROW_COUNT;
    IF already_posted > 0 THEN
        RAISE EXCEPTION 'A record''s % line is posted once', NEW."kind";
    END IF;

    RETURN NEW;
END;
$_$;

-- At commit, a transfer is two legs that cancel out, voided whole.
CREATE FUNCTION "check_transfer_group_balances"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    legs INTEGER;
    net BIGINT;
    reversed INTEGER;
BEGIN
    SELECT COUNT(*),
           COALESCE(SUM(l."amount"), 0),
           COUNT(*) FILTER (
               WHERE EXISTS (SELECT 1 FROM "ledger_entries" r WHERE r."reversesId" = l."id")
           )
      INTO legs, net, reversed
      FROM "ledger_entries" l
     WHERE l."groupId" = NEW."groupId" AND l."kind" = 'TRANSFER';

    IF legs = 0 THEN
        RETURN NULL;
    END IF;
    IF legs <> 2 OR net <> 0 THEN
        RAISE EXCEPTION 'A transfer is exactly two legs that cancel out';
    END IF;
    IF reversed <> 0 AND reversed <> legs THEN
        RAISE EXCEPTION 'A transfer is voided whole: both of its legs are reversed together';
    END IF;
    RETURN NULL;
END;
$$;

-- Nothing posts on or before a closed day.
CREATE FUNCTION "reject_posting_in_closed_period"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    closed DATE;
BEGIN
    SELECT max("closedThrough") INTO closed FROM "period_closings";
    IF closed IS NOT NULL AND NEW."date" <= closed THEN
        RAISE EXCEPTION 'The books are closed through %; post on a later day', closed;
    END IF;
    RETURN NEW;
END;
$$;

-- A closing only moves forward, and only through a day that is over in the
-- fleet's own zone. Tolerates an `operations` table with no row yet.
CREATE FUNCTION "check_period_closing"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    latest DATE;
    fleet_today DATE;
BEGIN
    SELECT max("closedThrough") INTO latest FROM "period_closings";
    IF latest IS NOT NULL AND NEW."closedThrough" <= latest THEN
        RAISE EXCEPTION 'The books are already closed through %', latest;
    END IF;
    SELECT (now() AT TIME ZONE "timeZone")::date INTO fleet_today FROM "operations" LIMIT 1;
    IF fleet_today IS NOT NULL AND NEW."closedThrough" >= fleet_today THEN
        RAISE EXCEPTION 'A period can only be closed through a day that is over';
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION "reject_mislabelled_revenue"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (NEW.type = 'FULL_DAY') IS DISTINCT FROM (NEW.amount >= NEW.target) THEN
    RAISE EXCEPTION 'A full day must meet its target, and only a full day may'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'revenues_full_day_meets_target';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION "reject_driver_advance_expense"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NEW."category" = 'DRIVER_ADVANCE' THEN
        RAISE EXCEPTION 'A driver advance is recorded as a debt, not as an expense';
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION "check_partner_is_active"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    PERFORM 1 FROM "users" u
     WHERE u."id" = NEW."partnerId"
       AND u."role" IN ('PARTNER', 'MANAGER_PARTNER')
       AND u."isActive";
    IF NOT FOUND THEN
        RAISE EXCEPTION 'A new % row names an active partner', TG_TABLE_NAME;
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION "check_sale_of_a_sold_motorcycle"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    PERFORM 1 FROM "motorcycles" m
     WHERE m."id" = NEW."motorcycleId"
       AND m."status" = 'SOLD'
       AND m."leftServiceOn" IS NOT NULL
       AND m."leftServiceOn" <= NEW."date"
       AND m."acquiredOn" <= NEW."date"
       FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'A sale is of a motorcycle marked sold, dated from the day it left the fleet';
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION "check_motorcycle_keeps_its_sale"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    sold_on DATE;
BEGIN
    SELECT s."date" INTO sold_on FROM "motorcycle_sales" s
     WHERE s."motorcycleId" = NEW."id" AND s."voidedAt" IS NULL;
    IF FOUND AND (
        NEW."status" <> 'SOLD'
        OR NEW."leftServiceOn" IS NULL
        OR NEW."leftServiceOn" > sold_on
        OR NEW."acquiredOn" > sold_on
    ) THEN
        RAISE EXCEPTION 'A motorcycle whose sale stands stays sold, gone and bought by the day of the sale';
    END IF;
    RETURN NEW;
END;
$$;

-- A connection event's fact and moment stay; its personal fields may only be
-- cleared, never rewritten.
CREATE FUNCTION "connection_event_scrub_only"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NEW."id" IS DISTINCT FROM OLD."id"
       OR NEW."userId" IS DISTINCT FROM OLD."userId"
       OR NEW."kind" IS DISTINCT FROM OLD."kind"
       OR NEW."occurredAt" IS DISTINCT FROM OLD."occurredAt"
       OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    THEN
        RAISE EXCEPTION 'Connection events are append-only except for scrubbing personal fields';
    END IF;
    IF (NEW."ipAddress" IS NOT NULL AND OLD."ipAddress" IS DISTINCT FROM NEW."ipAddress")
       OR (NEW."userAgent" IS NOT NULL AND OLD."userAgent" IS DISTINCT FROM NEW."userAgent")
       OR (NEW."countryCode" IS NOT NULL AND OLD."countryCode" IS DISTINCT FROM NEW."countryCode")
       OR (NEW."place" IS NOT NULL AND OLD."place" IS DISTINCT FROM NEW."place")
    THEN
        RAISE EXCEPTION 'Connection event personal fields may only be cleared, not rewritten';
    END IF;
    RETURN NEW;
END;
$$;

-- ==================================================================== Triggers
-- Triggers on one event fire in name order; the names below are chosen so a
-- refusal comes before a repair (`_facts_are_immutable` before
-- `_timestamps_are_maintained`).

-- ------------------------------------------------------------------ Ledger

CREATE TRIGGER "ledger_entries_are_immutable" BEFORE UPDATE OR DELETE ON "ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('The ledger is append-only: record a reversing entry instead');
CREATE TRIGGER "ledger_entries_refuse_truncate" BEFORE TRUNCATE ON "ledger_entries"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();
CREATE TRIGGER "ledger_entries_reversal_is_coherent" BEFORE INSERT OR UPDATE ON "ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION "check_ledger_reversal"();
CREATE TRIGGER "ledger_entries_not_in_closed_period" BEFORE INSERT ON "ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION "reject_posting_in_closed_period"();
CREATE TRIGGER "ledger_entries_tally_with_their_record" BEFORE INSERT ON "ledger_entries"
  FOR EACH ROW WHEN (NEW."reversesId" IS NULL AND NEW."kind" NOT IN ('TRANSFER', 'ADJUSTMENT', 'REVERSAL'))
  EXECUTE FUNCTION "check_ledger_line_matches_its_record"();
CREATE CONSTRAINT TRIGGER "ledger_entries_reversal_voids_its_record" AFTER INSERT ON "ledger_entries"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW."reversesId" IS NOT NULL)
  EXECUTE FUNCTION "check_reversed_record_is_voided"();
CREATE CONSTRAINT TRIGGER "ledger_entries_transfer_group_balances" AFTER INSERT ON "ledger_entries"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW."kind" IN ('TRANSFER', 'REVERSAL') AND NEW."groupId" IS NOT NULL)
  EXECUTE FUNCTION "check_transfer_group_balances"();

-- --------------------------------------------------------- Money documents
-- The same eleven rules on each of the seven tables; the free text a manager
-- may still fill in is what `freeze_facts_except` leaves out.

CREATE TRIGGER "revenues_are_born_live" BEFORE INSERT ON "revenues"
  FOR EACH ROW EXECUTE FUNCTION "reject_record_born_voided"();
CREATE TRIGGER "revenues_correction_is_coherent" BEFORE INSERT ON "revenues"
  FOR EACH ROW EXECUTE FUNCTION "money_document_correction_is_coherent"();
CREATE TRIGGER "revenues_lineage_on_insert" BEFORE INSERT ON "revenues"
  FOR EACH ROW EXECUTE FUNCTION "money_document_lineage_on_insert"();
CREATE TRIGGER "revenues_full_day_meets_target" BEFORE INSERT ON "revenues"
  FOR EACH ROW EXECUTE FUNCTION "reject_mislabelled_revenue"();
CREATE CONSTRAINT TRIGGER "revenues_are_posted" AFTER INSERT ON "revenues"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "check_record_is_posted"();
CREATE TRIGGER "revenues_facts_are_immutable" BEFORE UPDATE ON "revenues"
  FOR EACH ROW EXECUTE FUNCTION "freeze_facts_except"('voidedAt', 'voidedById', 'voidReason', 'updatedAt', 'note', 'reason');
CREATE TRIGGER "revenues_voided_are_frozen" BEFORE UPDATE ON "revenues"
  FOR EACH ROW EXECUTE FUNCTION "reject_voided_document_mutation"();
CREATE TRIGGER "revenues_timestamps_are_maintained" BEFORE UPDATE ON "revenues"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE CONSTRAINT TRIGGER "revenues_void_is_reversed" AFTER UPDATE OF "voidedAt" ON "revenues"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD."voidedAt" IS NULL AND NEW."voidedAt" IS NOT NULL)
  EXECUTE FUNCTION "check_voided_record_is_reversed"('revenueId');
CREATE TRIGGER "revenues_are_not_deleted" BEFORE DELETE ON "revenues"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Money documents cannot be deleted; void them and record a reversing entry instead');
CREATE TRIGGER "revenues_refuse_truncate" BEFORE TRUNCATE ON "revenues"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

CREATE TRIGGER "expenses_are_born_live" BEFORE INSERT ON "expenses"
  FOR EACH ROW EXECUTE FUNCTION "reject_record_born_voided"();
CREATE TRIGGER "expenses_correction_is_coherent" BEFORE INSERT ON "expenses"
  FOR EACH ROW EXECUTE FUNCTION "money_document_correction_is_coherent"();
CREATE TRIGGER "expenses_lineage_on_insert" BEFORE INSERT ON "expenses"
  FOR EACH ROW EXECUTE FUNCTION "money_document_lineage_on_insert"();
CREATE TRIGGER "expenses_are_not_driver_advances" BEFORE INSERT ON "expenses"
  FOR EACH ROW EXECUTE FUNCTION "reject_driver_advance_expense"();
CREATE CONSTRAINT TRIGGER "expenses_are_posted" AFTER INSERT ON "expenses"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "check_record_is_posted"();
CREATE TRIGGER "expenses_facts_are_immutable" BEFORE UPDATE ON "expenses"
  FOR EACH ROW EXECUTE FUNCTION "freeze_facts_except"('voidedAt', 'voidedById', 'voidReason', 'updatedAt', 'description', 'supplier');
CREATE TRIGGER "expenses_voided_are_frozen" BEFORE UPDATE ON "expenses"
  FOR EACH ROW EXECUTE FUNCTION "reject_voided_document_mutation"();
CREATE TRIGGER "expenses_timestamps_are_maintained" BEFORE UPDATE ON "expenses"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE CONSTRAINT TRIGGER "expenses_void_is_reversed" AFTER UPDATE OF "voidedAt" ON "expenses"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD."voidedAt" IS NULL AND NEW."voidedAt" IS NOT NULL)
  EXECUTE FUNCTION "check_voided_record_is_reversed"('expenseId');
CREATE TRIGGER "expenses_are_not_deleted" BEFORE DELETE ON "expenses"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Money documents cannot be deleted; void them and record a reversing entry instead');
CREATE TRIGGER "expenses_refuse_truncate" BEFORE TRUNCATE ON "expenses"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

CREATE TRIGGER "contributions_are_born_live" BEFORE INSERT ON "contributions"
  FOR EACH ROW EXECUTE FUNCTION "reject_record_born_voided"();
CREATE TRIGGER "contributions_correction_is_coherent" BEFORE INSERT ON "contributions"
  FOR EACH ROW EXECUTE FUNCTION "money_document_correction_is_coherent"();
CREATE TRIGGER "contributions_lineage_on_insert" BEFORE INSERT ON "contributions"
  FOR EACH ROW EXECUTE FUNCTION "money_document_lineage_on_insert"();
CREATE TRIGGER "contributions_name_an_active_partner" BEFORE INSERT ON "contributions"
  FOR EACH ROW EXECUTE FUNCTION "check_partner_is_active"();
CREATE CONSTRAINT TRIGGER "contributions_are_posted" AFTER INSERT ON "contributions"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "check_record_is_posted"();
CREATE TRIGGER "contributions_facts_are_immutable" BEFORE UPDATE ON "contributions"
  FOR EACH ROW EXECUTE FUNCTION "freeze_facts_except"('voidedAt', 'voidedById', 'voidReason', 'updatedAt', 'reference', 'purpose');
CREATE TRIGGER "contributions_voided_are_frozen" BEFORE UPDATE ON "contributions"
  FOR EACH ROW EXECUTE FUNCTION "reject_voided_document_mutation"();
CREATE TRIGGER "contributions_timestamps_are_maintained" BEFORE UPDATE ON "contributions"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE CONSTRAINT TRIGGER "contributions_void_is_reversed" AFTER UPDATE OF "voidedAt" ON "contributions"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD."voidedAt" IS NULL AND NEW."voidedAt" IS NOT NULL)
  EXECUTE FUNCTION "check_voided_record_is_reversed"('contributionId');
CREATE TRIGGER "contributions_are_not_deleted" BEFORE DELETE ON "contributions"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Money documents cannot be deleted; void them and record a reversing entry instead');
CREATE TRIGGER "contributions_refuse_truncate" BEFORE TRUNCATE ON "contributions"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

CREATE TRIGGER "contribution_transfers_are_immutable" BEFORE UPDATE OR DELETE ON "contribution_transfers"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('The transfer behind a contribution cannot change; void the contribution instead');
CREATE TRIGGER "contribution_transfers_refuse_truncate" BEFORE TRUNCATE ON "contribution_transfers"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

CREATE TRIGGER "debts_are_born_live" BEFORE INSERT ON "debts"
  FOR EACH ROW EXECUTE FUNCTION "reject_record_born_voided"();
CREATE TRIGGER "debts_correction_is_coherent" BEFORE INSERT ON "debts"
  FOR EACH ROW EXECUTE FUNCTION "money_document_correction_is_coherent"();
CREATE TRIGGER "debts_lineage_on_insert" BEFORE INSERT ON "debts"
  FOR EACH ROW EXECUTE FUNCTION "money_document_lineage_on_insert"();
CREATE CONSTRAINT TRIGGER "debts_are_posted" AFTER INSERT ON "debts"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "check_record_is_posted"();
CREATE TRIGGER "debts_facts_are_immutable" BEFORE UPDATE ON "debts"
  FOR EACH ROW EXECUTE FUNCTION "freeze_facts_except"('voidedAt', 'voidedById', 'voidReason', 'updatedAt', 'dueOn', 'description');
CREATE TRIGGER "debts_voided_are_frozen" BEFORE UPDATE ON "debts"
  FOR EACH ROW EXECUTE FUNCTION "reject_voided_document_mutation"();
CREATE TRIGGER "debts_timestamps_are_maintained" BEFORE UPDATE ON "debts"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE CONSTRAINT TRIGGER "debts_void_is_reversed" AFTER UPDATE OF "voidedAt" ON "debts"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD."voidedAt" IS NULL AND NEW."voidedAt" IS NOT NULL)
  EXECUTE FUNCTION "check_voided_record_is_reversed"('debtId');
CREATE TRIGGER "debts_are_not_deleted" BEFORE DELETE ON "debts"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Money documents cannot be deleted; void them and record a reversing entry instead');
CREATE TRIGGER "debts_refuse_truncate" BEFORE TRUNCATE ON "debts"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

CREATE TRIGGER "repayments_are_born_live" BEFORE INSERT ON "repayments"
  FOR EACH ROW EXECUTE FUNCTION "reject_record_born_voided"();
CREATE TRIGGER "repayments_correction_is_coherent" BEFORE INSERT ON "repayments"
  FOR EACH ROW EXECUTE FUNCTION "money_document_correction_is_coherent"();
CREATE TRIGGER "repayments_lineage_on_insert" BEFORE INSERT ON "repayments"
  FOR EACH ROW EXECUTE FUNCTION "money_document_lineage_on_insert"();
CREATE CONSTRAINT TRIGGER "repayments_are_posted" AFTER INSERT ON "repayments"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "check_record_is_posted"();
CREATE TRIGGER "repayments_facts_are_immutable" BEFORE UPDATE ON "repayments"
  FOR EACH ROW EXECUTE FUNCTION "freeze_facts_except"('voidedAt', 'voidedById', 'voidReason', 'updatedAt', 'note');
CREATE TRIGGER "repayments_voided_are_frozen" BEFORE UPDATE ON "repayments"
  FOR EACH ROW EXECUTE FUNCTION "reject_voided_document_mutation"();
CREATE TRIGGER "repayments_timestamps_are_maintained" BEFORE UPDATE ON "repayments"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE CONSTRAINT TRIGGER "repayments_void_is_reversed" AFTER UPDATE OF "voidedAt" ON "repayments"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD."voidedAt" IS NULL AND NEW."voidedAt" IS NOT NULL)
  EXECUTE FUNCTION "check_voided_record_is_reversed"('repaymentId');
CREATE TRIGGER "repayments_are_not_deleted" BEFORE DELETE ON "repayments"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Money documents cannot be deleted; void them and record a reversing entry instead');
CREATE TRIGGER "repayments_refuse_truncate" BEFORE TRUNCATE ON "repayments"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

CREATE TRIGGER "motorcycle_sales_are_born_live" BEFORE INSERT ON "motorcycle_sales"
  FOR EACH ROW EXECUTE FUNCTION "reject_record_born_voided"();
CREATE TRIGGER "motorcycle_sales_correction_is_coherent" BEFORE INSERT ON "motorcycle_sales"
  FOR EACH ROW EXECUTE FUNCTION "money_document_correction_is_coherent"();
CREATE TRIGGER "motorcycle_sales_lineage_on_insert" BEFORE INSERT ON "motorcycle_sales"
  FOR EACH ROW EXECUTE FUNCTION "money_document_lineage_on_insert"();
CREATE TRIGGER "motorcycle_sales_sell_a_sold_motorcycle" BEFORE INSERT ON "motorcycle_sales"
  FOR EACH ROW EXECUTE FUNCTION "check_sale_of_a_sold_motorcycle"();
CREATE CONSTRAINT TRIGGER "motorcycle_sales_are_posted" AFTER INSERT ON "motorcycle_sales"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "check_record_is_posted"();
CREATE TRIGGER "motorcycle_sales_facts_are_immutable" BEFORE UPDATE ON "motorcycle_sales"
  FOR EACH ROW EXECUTE FUNCTION "freeze_facts_except"('voidedAt', 'voidedById', 'voidReason', 'updatedAt');
CREATE TRIGGER "motorcycle_sales_voided_are_frozen" BEFORE UPDATE ON "motorcycle_sales"
  FOR EACH ROW EXECUTE FUNCTION "reject_voided_document_mutation"();
CREATE TRIGGER "motorcycle_sales_timestamps_are_maintained" BEFORE UPDATE ON "motorcycle_sales"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE CONSTRAINT TRIGGER "motorcycle_sales_void_is_reversed" AFTER UPDATE OF "voidedAt" ON "motorcycle_sales"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD."voidedAt" IS NULL AND NEW."voidedAt" IS NOT NULL)
  EXECUTE FUNCTION "check_voided_record_is_reversed"('saleId');
CREATE TRIGGER "motorcycle_sales_are_not_deleted" BEFORE DELETE ON "motorcycle_sales"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Money documents cannot be deleted; void them and record a reversing entry instead');
CREATE TRIGGER "motorcycle_sales_refuse_truncate" BEFORE TRUNCATE ON "motorcycle_sales"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

CREATE TRIGGER "payouts_are_born_live" BEFORE INSERT ON "payouts"
  FOR EACH ROW EXECUTE FUNCTION "reject_record_born_voided"();
CREATE TRIGGER "payouts_correction_is_coherent" BEFORE INSERT ON "payouts"
  FOR EACH ROW EXECUTE FUNCTION "money_document_correction_is_coherent"();
CREATE TRIGGER "payouts_lineage_on_insert" BEFORE INSERT ON "payouts"
  FOR EACH ROW EXECUTE FUNCTION "money_document_lineage_on_insert"();
CREATE TRIGGER "payouts_name_an_active_partner" BEFORE INSERT ON "payouts"
  FOR EACH ROW EXECUTE FUNCTION "check_partner_is_active"();
CREATE CONSTRAINT TRIGGER "payouts_are_posted" AFTER INSERT ON "payouts"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "check_record_is_posted"();
CREATE TRIGGER "payouts_facts_are_immutable" BEFORE UPDATE ON "payouts"
  FOR EACH ROW EXECUTE FUNCTION "freeze_facts_except"('voidedAt', 'voidedById', 'voidReason', 'updatedAt');
CREATE TRIGGER "payouts_voided_are_frozen" BEFORE UPDATE ON "payouts"
  FOR EACH ROW EXECUTE FUNCTION "reject_voided_document_mutation"();
CREATE TRIGGER "payouts_timestamps_are_maintained" BEFORE UPDATE ON "payouts"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE CONSTRAINT TRIGGER "payouts_void_is_reversed" AFTER UPDATE OF "voidedAt" ON "payouts"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD."voidedAt" IS NULL AND NEW."voidedAt" IS NOT NULL)
  EXECUTE FUNCTION "check_voided_record_is_reversed"('payoutId');
CREATE TRIGGER "payouts_are_not_deleted" BEFORE DELETE ON "payouts"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Money documents cannot be deleted; void them and record a reversing entry instead');
CREATE TRIGGER "payouts_refuse_truncate" BEFORE TRUNCATE ON "payouts"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

-- ------------------------------------------------- Audit trail and closings

CREATE TRIGGER "audit_events_are_immutable" BEFORE UPDATE OR DELETE ON "audit_events"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Audit events are append-only');
CREATE TRIGGER "audit_events_refuse_truncate" BEFORE TRUNCATE ON "audit_events"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

CREATE TRIGGER "period_closings_move_forward" BEFORE INSERT ON "period_closings"
  FOR EACH ROW EXECUTE FUNCTION "check_period_closing"();
CREATE TRIGGER "period_closings_are_immutable" BEFORE UPDATE OR DELETE ON "period_closings"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('A closed period stays closed: closings are neither changed nor removed');
CREATE TRIGGER "period_closings_refuse_truncate" BEFORE TRUNCATE ON "period_closings"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

-- ---------------------------------------------------------------- Accounts

CREATE TRIGGER "users_timestamps_are_maintained" BEFORE UPDATE ON "users"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE TRIGGER "users_refuse_truncate" BEFORE TRUNCATE ON "users"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();
CREATE TRIGGER "locales_refuse_truncate" BEFORE TRUNCATE ON "locales"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();
CREATE TRIGGER "scheduler_runs_refuse_truncate" BEFORE TRUNCATE ON "scheduler_runs"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

CREATE TRIGGER "connection_events_created_at_is_frozen" BEFORE UPDATE ON "connection_events"
  FOR EACH ROW EXECUTE FUNCTION "freeze_created_at"();
CREATE TRIGGER "connection_events_scrub_only" BEFORE UPDATE ON "connection_events"
  FOR EACH ROW EXECUTE FUNCTION "connection_event_scrub_only"();
CREATE TRIGGER "connection_events_refuse_delete" BEFORE DELETE ON "connection_events"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Connection events cannot be deleted');
CREATE TRIGGER "connection_events_refuse_truncate" BEFORE TRUNCATE ON "connection_events"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

CREATE TRIGGER "sessions_created_at_is_frozen" BEFORE UPDATE ON "sessions"
  FOR EACH ROW EXECUTE FUNCTION "freeze_created_at"();
CREATE TRIGGER "trusted_devices_created_at_is_frozen" BEFORE UPDATE ON "trusted_devices"
  FOR EACH ROW EXECUTE FUNCTION "freeze_created_at"();
CREATE TRIGGER "push_subscriptions_created_at_is_frozen" BEFORE UPDATE ON "push_subscriptions"
  FOR EACH ROW EXECUTE FUNCTION "freeze_created_at"();

-- ------------------------------------------------------------------- Fleet
-- Master data is corrected in place with a reason on the audit trail, and
-- never deleted: no grant, a DELETE trigger where a row is a record of its
-- own, and a TRUNCATE guard everywhere.

CREATE TRIGGER "motorcycles_keep_their_sale" BEFORE UPDATE OF "status", "leftServiceOn", "acquiredOn" ON "motorcycles"
  FOR EACH ROW EXECUTE FUNCTION "check_motorcycle_keeps_its_sale"();
CREATE TRIGGER "motorcycles_timestamps_are_maintained" BEFORE UPDATE ON "motorcycles"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE TRIGGER "motorcycles_refuse_truncate" BEFORE TRUNCATE ON "motorcycles"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

CREATE TRIGGER "motorcycle_papers_are_not_deleted" BEFORE DELETE ON "motorcycle_papers"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Rows that are corrected in place cannot be deleted');
CREATE TRIGGER "motorcycle_papers_timestamps_are_maintained" BEFORE UPDATE ON "motorcycle_papers"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE TRIGGER "motorcycle_papers_refuse_truncate" BEFORE TRUNCATE ON "motorcycle_papers"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

CREATE TRIGGER "drivers_timestamps_are_maintained" BEFORE UPDATE ON "drivers"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE TRIGGER "drivers_refuse_truncate" BEFORE TRUNCATE ON "drivers"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

CREATE TRIGGER "assignments_timestamps_are_maintained" BEFORE UPDATE ON "assignments"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE TRIGGER "assignments_refuse_truncate" BEFORE TRUNCATE ON "assignments"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

CREATE TRIGGER "log_entries_are_not_deleted" BEFORE DELETE ON "log_entries"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Rows that are corrected in place cannot be deleted');
CREATE TRIGGER "log_entries_timestamps_are_maintained" BEFORE UPDATE ON "log_entries"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE TRIGGER "log_entries_refuse_truncate" BEFORE TRUNCATE ON "log_entries"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

CREATE TRIGGER "tasks_are_not_deleted" BEFORE DELETE ON "tasks"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Rows that are corrected in place cannot be deleted');
CREATE TRIGGER "tasks_timestamps_are_maintained" BEFORE UPDATE ON "tasks"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE TRIGGER "tasks_refuse_truncate" BEFORE TRUNCATE ON "tasks"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

-- --------------------------------------------------------- Operating terms

CREATE TRIGGER "operations_timestamps_are_maintained" BEFORE UPDATE ON "operations"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE TRIGGER "operations_refuse_truncate" BEFORE TRUNCATE ON "operations"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

-- ==================================================================== Locales
-- The languages the application ships; a preference cannot name another.

INSERT INTO "locales" ("code") VALUES ('fr'), ('en');
