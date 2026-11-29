-- An address can be proved without closing the books, a manager can send the
-- operator a short note, and a billing fact the platform already mails is
-- also kept where the person can read it.
--
-- Rules only over what this migration adds: no row written before can break them.
-- `emailVerifiedAt` starts null on every account.

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "emailVerifiedAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "email_verifications" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account_notices" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "days" INTEGER,
    "fleetName" TEXT,
    "amount" INTEGER,
    "currencyCode" TEXT,
    "throughOn" DATE,
    "note" TEXT,
    "href" TEXT NOT NULL,
    "readAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_notices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_feedback" (
    "id" UUID NOT NULL,
    "fleetId" UUID NOT NULL DEFAULT current_fleet(),
    "authorId" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_feedback_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "email_verifications_tokenHash_key" ON "email_verifications"("tokenHash");

-- CreateIndex
CREATE INDEX "email_verifications_userId_idx" ON "email_verifications"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "account_notices_dedupeKey_key" ON "account_notices"("dedupeKey");

-- CreateIndex
CREATE INDEX "account_notices_userId_createdAt_idx" ON "account_notices"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "product_feedback_fleetId_createdAt_idx" ON "product_feedback"("fleetId", "createdAt");

-- AddForeignKey
ALTER TABLE "email_verifications" ADD CONSTRAINT "email_verifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_notices" ADD CONSTRAINT "account_notices_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_feedback" ADD CONSTRAINT "product_feedback_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "product_feedback" ADD CONSTRAINT "product_feedback_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- --------------------------------------------------------------- The address

ALTER TABLE "users"
  ADD CONSTRAINT "users_verified_address_is_present"
  CHECK ("emailVerifiedAt" IS NULL OR "email" IS NOT NULL);

ALTER TABLE "email_verifications"
  ADD CONSTRAINT "email_verifications_address_lowercase" CHECK ("email" = lower("email")),
  ADD CONSTRAINT "email_verifications_expire_after_creation" CHECK ("expiresAt" > "createdAt");

CREATE TRIGGER "email_verifications_created_at_is_fixed" BEFORE UPDATE ON "email_verifications"
  FOR EACH ROW EXECUTE FUNCTION "freeze_created_at"();

-- --------------------------------------------------------------- The notices

ALTER TABLE "account_notices"
  ADD CONSTRAINT "account_notices_kind_known" CHECK ("kind" IN (
    'paymentConfirmed', 'paymentRejected', 'trialExtended',
    'trialEnding', 'trialEnded', 'trialLapsed',
    'paidEnding', 'paidEnded', 'paidLapsed'
  )),
  ADD CONSTRAINT "account_notices_amount_is_whole" CHECK (
    ("amount" IS NULL) = ("currencyCode" IS NULL)
    AND ("amount" IS NULL OR "amount" >= 0)
  ),
  ADD CONSTRAINT "account_notices_href_present" CHECK (char_length("href") BETWEEN 1 AND 200),
  ADD CONSTRAINT "account_notices_dedupe_present" CHECK (char_length("dedupeKey") BETWEEN 1 AND 200);

CREATE TRIGGER "account_notices_facts_are_fixed" BEFORE UPDATE ON "account_notices"
  FOR EACH ROW EXECUTE FUNCTION "freeze_facts_except"('readAt', 'updatedAt');
CREATE TRIGGER "account_notices_timestamps_are_maintained" BEFORE UPDATE ON "account_notices"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE TRIGGER "account_notices_are_not_deleted" BEFORE DELETE ON "account_notices"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Account notices cannot be deleted; mark them read');
CREATE TRIGGER "account_notices_refuse_truncate" BEFORE TRUNCATE ON "account_notices"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

-- --------------------------------------------------------------- The notes

ALTER TABLE "product_feedback"
  ADD CONSTRAINT "product_feedback_body_bounded" CHECK (char_length(btrim("body")) BETWEEN 1 AND 2000);

CREATE TRIGGER "product_feedback_are_not_changed" BEFORE UPDATE ON "product_feedback"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Feedback cannot be changed');
CREATE TRIGGER "product_feedback_are_not_deleted" BEFORE DELETE ON "product_feedback"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Feedback cannot be deleted');
CREATE TRIGGER "product_feedback_refuse_truncate" BEFORE TRUNCATE ON "product_feedback"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

ALTER TABLE "product_feedback" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "fleet_rows" ON "product_feedback"
  USING ("fleetId" = (SELECT "current_fleet"()))
  WITH CHECK ("fleetId" = (SELECT "current_fleet"()));

-- What managers have sent, newest first. Refuses anyone who is not an operator.
CREATE FUNCTION "platform_feedback"()
RETURNS TABLE (
  id uuid,
  "fleetId" uuid,
  "fleetName" text,
  "fleetReference" text,
  "authorName" text,
  body text,
  "createdAt" timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM "refuse_unless_platform_operator"();
  RETURN QUERY
  SELECT pf.id, pf."fleetId", f.name, f.reference, u.name, pf.body, pf."createdAt"
    FROM "product_feedback" pf
    JOIN "fleets" f ON f.id = pf."fleetId"
    JOIN "users" u ON u.id = pf."authorId"
   ORDER BY pf."createdAt" DESC
   LIMIT 100;
END;
$$;

-- How far fleets have got, counted from the books. Same door as the console.
CREATE FUNCTION "platform_activation"()
RETURNS TABLE (
  opened integer,
  "setupComplete" integer,
  "trialOpen" integer,
  "paidOnce" integer,
  "lastEntryAt" timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM "refuse_unless_platform_operator"();
  RETURN QUERY
  SELECT
    (SELECT count(*)::integer FROM "fleets"),
    (SELECT count(*)::integer FROM "fleets" f
      WHERE EXISTS (SELECT 1 FROM "operations" o WHERE o."fleetId" = f.id)
        AND EXISTS (
          SELECT 1 FROM "drivers" d
           WHERE d."fleetId" = f.id AND d."anonymizedAt" IS NULL
        )
        AND EXISTS (
          SELECT 1 FROM "motorcycles" m
           WHERE m."fleetId" = f.id
             AND m."enteredServiceOn" IS NOT NULL
             AND m."enteredServiceOn" <= current_date
             AND (m."leftServiceOn" IS NULL OR m."leftServiceOn" >= current_date)
        )),
    (SELECT count(*)::integer FROM "fleets"
      WHERE status = 'TRIAL' AND "trialEndsAt" > CURRENT_TIMESTAMP),
    (SELECT count(*)::integer FROM "fleets" f
      WHERE EXISTS (
        SELECT 1 FROM "subscription_payments" p
         WHERE p."fleetId" = f.id AND p.status = 'CONFIRMED'
      )),
    (SELECT max(v) FROM (
      SELECT max(r."createdAt") AS v FROM "revenues" r
      UNION ALL
      SELECT max(e."createdAt") FROM "expenses" e
    ) writes);
END;
$$;
