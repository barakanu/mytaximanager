-- The platform collects what fleets pay, from a console instead of a shell.
--
-- 1. A fleet carries a short reference a payer writes on a transfer or a
--    mobile-money payment (`MT-` and six characters that cannot be misread),
--    a contact telephone, and when its terms were accepted. The plan column
--    goes: every fleet held STARTER, and the price now follows the fleet's
--    size on each payment, so the column said nothing.
-- 2. What a fleet may write (status, trial end, paid-through day) changes only
--    under a platform operator's actor or as the schema owner.
-- 3. `platform_operators` names the people who run the platform; the
--    application reads it and nothing else.
-- 4. `subscription_payments`: what a fleet paid, or says it paid. A manager
--    declares; an operator confirms (dating what it opens and numbering its
--    receipt) or rejects. Decided rows do not move, except a confirmed one
--    voided with a note.
-- 5. `invitations`: a link a manager hands out; good once, until it expires.
-- 6. `password_resets`: a link sent to an account's address.
--
-- Nothing already written is rewritten: the new fleet columns are filled for
-- existing fleets (a reference each, no contact, no acceptance date).
--
-- Rules only over what this migration adds: no row written before can break them.

-- ------------------------------------------------------------------- Fleets

CREATE FUNCTION "new_fleet_reference"() RETURNS text
LANGUAGE plpgsql VOLATILE SET search_path = public, pg_temp AS $$
DECLARE
    alphabet constant text := '23456789ABCDEFGHJKMNPQRSTVWXYZ';
    code text := 'MT-';
BEGIN
    FOR i IN 1..6 LOOP
        code := code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    END LOOP;
    RETURN code;
END;
$$;

ALTER TABLE "fleets"
  ADD COLUMN "reference" TEXT NOT NULL DEFAULT "new_fleet_reference"(),
  ADD COLUMN "contactPhone" TEXT,
  ADD COLUMN "termsAcceptedAt" TIMESTAMPTZ(3),
  DROP COLUMN "plan";

DROP TYPE "FleetPlan";

CREATE UNIQUE INDEX "fleets_reference_key" ON "fleets"("reference");

ALTER TABLE "fleets"
  ADD CONSTRAINT "fleets_reference_shape" CHECK ("reference" ~ '^MT-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{6}$'),
  ADD CONSTRAINT "fleets_contact_phone_shape" CHECK (
    "contactPhone" IS NULL OR (btrim("contactPhone") <> '' AND char_length("contactPhone") <= 40)
  );

-- ---------------------------------------------------------- Platform operators

CREATE TABLE "platform_operators" (
    "userId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_operators_pkey" PRIMARY KEY ("userId")
);

ALTER TABLE "platform_operators" ADD CONSTRAINT "platform_operators_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Whether the actor this transaction names runs the platform. An account that
-- was deactivated stops running it at once.
CREATE FUNCTION "is_platform_operator"() RETURNS boolean
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
    SELECT EXISTS (
        SELECT 1
          FROM "platform_operators" p
          JOIN "users" u ON u.id = p."userId"
         WHERE p."userId" = (SELECT "current_actor"())
           AND u."isActive"
    )
$$;

CREATE FUNCTION "refuse_unless_platform_operator"() RETURNS void
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
BEGIN
    IF NOT "is_platform_operator"() THEN
        RAISE EXCEPTION 'platform_operator_required: only a platform operator reads across fleets'
          USING ERRCODE = '42501', CONSTRAINT = 'platform_operator_required';
    END IF;
END;
$$;

-- ------------------------------------------------- What a fleet may write

-- The application role may update a fleet row (its name, its contact), and a
-- platform operator's console updates what it may write through the same
-- role. Without an operator named on the transaction, those three columns
-- stay where they are; the schema owner's tools still move them.
CREATE FUNCTION "fleet_billing_is_the_platforms"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF (NEW."status", NEW."trialEndsAt", NEW."paidThroughOn")
         IS DISTINCT FROM (OLD."status", OLD."trialEndsAt", OLD."paidThroughOn")
       AND NOT "is_platform_operator"()
       AND current_user <> (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID)
    THEN
        RAISE EXCEPTION 'fleets_billing_is_the_platforms: only a platform operator changes what a fleet may write'
          USING ERRCODE = '42501', CONSTRAINT = 'fleets_billing_is_the_platforms';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "fleets_billing_is_the_platforms" BEFORE UPDATE ON "fleets"
  FOR EACH ROW EXECUTE FUNCTION "fleet_billing_is_the_platforms"();
CREATE TRIGGER "fleets_facts_are_fixed" BEFORE UPDATE ON "fleets"
  FOR EACH ROW EXECUTE FUNCTION "freeze_facts_except"(
    'name', 'contactPhone', 'status', 'trialEndsAt', 'paidThroughOn', 'updatedAt'
  );

-- ------------------------------------------------------ Subscription payments

CREATE TABLE "subscription_payments" (
    "id" UUID NOT NULL,
    "fleetId" UUID NOT NULL DEFAULT current_fleet(),
    "status" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "months" INTEGER NOT NULL,
    "plan" TEXT NOT NULL,
    "paidOn" DATE NOT NULL,
    "payerReference" TEXT,
    "coversFrom" DATE,
    "coversThrough" DATE,
    "receiptNumber" TEXT,
    "declaredById" UUID,
    "decidedById" UUID,
    "decidedAt" TIMESTAMPTZ(3),
    "note" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "subscription_payments_amount_positive" CHECK ("amount" > 0),
    CONSTRAINT "subscription_payments_months_range" CHECK ("months" BETWEEN 1 AND 36),
    CONSTRAINT "subscription_payments_currency_shape" CHECK ("currencyCode" ~ '^[A-Z]{3}$'),
    CONSTRAINT "subscription_payments_payer_reference_shape" CHECK (
      "payerReference" IS NULL OR (btrim("payerReference") <> '' AND char_length("payerReference") <= 120)
    ),
    CONSTRAINT "subscription_payments_note_shape" CHECK (
      "note" IS NULL OR (btrim("note") <> '' AND char_length("note") <= 500)
    ),
    -- A declared payment names who declared it; a decided one, who decided and when.
    CONSTRAINT "subscription_payments_declared_has_a_declarer" CHECK ("status" <> 'DECLARED' OR "declaredById" IS NOT NULL),
    CONSTRAINT "subscription_payments_decision_is_whole" CHECK (
      ("status" = 'DECLARED') = ("decidedAt" IS NULL) AND ("decidedAt" IS NULL) = ("decidedById" IS NULL)
    ),
    -- What a confirmed payment opens and the receipt it was given.
    CONSTRAINT "subscription_payments_confirmation_is_whole" CHECK (
      ("status" IN ('CONFIRMED', 'VOIDED'))
        = ("coversFrom" IS NOT NULL AND "coversThrough" IS NOT NULL AND "receiptNumber" IS NOT NULL)
    ),
    CONSTRAINT "subscription_payments_covers_in_order" CHECK ("coversThrough" >= "coversFrom"),
    CONSTRAINT "subscription_payments_refusal_says_why" CHECK ("status" NOT IN ('REJECTED', 'VOIDED') OR "note" IS NOT NULL)
);

-- The domain's words (`@mtm/domain` pricing), read back by domain-vocabulary.test.ts.
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_status_known" CHECK ("status" IN ('DECLARED', 'CONFIRMED', 'REJECTED', 'VOIDED'));
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_method_known" CHECK ("method" IN ('MOBILE_MONEY', 'BANK_TRANSFER', 'CASH', 'OTHER'));
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_plan_known" CHECK ("plan" IN ('ESSENTIAL', 'PRO', 'FLEET'));

CREATE UNIQUE INDEX "subscription_payments_receiptNumber_key" ON "subscription_payments"("receiptNumber");
CREATE INDEX "subscription_payments_fleetId_createdAt_idx" ON "subscription_payments"("fleetId", "createdAt");
CREATE INDEX "subscription_payments_status_idx" ON "subscription_payments"("status");

ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_declaredById_fkey" FOREIGN KEY ("declaredById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- DECLARED becomes CONFIRMED or REJECTED once; CONFIRMED may become VOIDED,
-- with nothing else changed but the note. The fleet, the declarer and the
-- creation never move.
CREATE FUNCTION "subscription_payment_is_decided_once"() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF (NEW."id", NEW."fleetId", NEW."declaredById")
         IS DISTINCT FROM (OLD."id", OLD."fleetId", OLD."declaredById") THEN
        RAISE EXCEPTION 'subscription_payments_decided_once: a payment stays the fleet''s and its declarer''s'
          USING ERRCODE = '23514', CONSTRAINT = 'subscription_payments_decided_once';
    END IF;
    IF OLD."status" = 'DECLARED' AND NEW."status" IN ('CONFIRMED', 'REJECTED') THEN
        RETURN NEW;
    END IF;
    IF OLD."status" = 'CONFIRMED' AND NEW."status" = 'VOIDED'
       AND (to_jsonb(NEW) - ARRAY['status', 'note', 'updatedAt'])
           = (to_jsonb(OLD) - ARRAY['status', 'note', 'updatedAt']) THEN
        RETURN NEW;
    END IF;
    IF NEW IS NOT DISTINCT FROM OLD THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'subscription_payments_decided_once: a % payment cannot become %', OLD."status", NEW."status"
      USING ERRCODE = '23514', CONSTRAINT = 'subscription_payments_decided_once';
END;
$$;

CREATE TRIGGER "subscription_payments_decided_once" BEFORE UPDATE ON "subscription_payments"
  FOR EACH ROW EXECUTE FUNCTION "subscription_payment_is_decided_once"();
CREATE TRIGGER "subscription_payments_timestamps_are_maintained" BEFORE UPDATE ON "subscription_payments"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE TRIGGER "subscription_payments_are_not_deleted" BEFORE DELETE ON "subscription_payments"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Payments cannot be deleted; void a confirmed one instead');
CREATE TRIGGER "subscription_payments_refuse_truncate" BEFORE TRUNCATE ON "subscription_payments"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

ALTER TABLE "subscription_payments" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "fleet_rows_read" ON "subscription_payments" FOR SELECT
  USING ("fleetId" = (SELECT "current_fleet"()));
-- A manager declares; only an operator writes a payment born decided.
CREATE POLICY "fleet_declares_operator_records" ON "subscription_payments" FOR INSERT
  WITH CHECK ("fleetId" = (SELECT "current_fleet"()) AND ("status" = 'DECLARED' OR "is_platform_operator"()));
CREATE POLICY "operator_decides" ON "subscription_payments" FOR UPDATE
  USING ("fleetId" = (SELECT "current_fleet"()) AND "is_platform_operator"())
  WITH CHECK ("fleetId" = (SELECT "current_fleet"()) AND "is_platform_operator"());

-- --------------------------------------------------------------- Invitations

CREATE TABLE "invitations" (
    "id" UUID NOT NULL,
    "fleetId" UUID NOT NULL DEFAULT current_fleet(),
    "role" "Role" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdById" UUID NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "acceptedAt" TIMESTAMPTZ(3),
    "acceptedById" UUID,
    "revokedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invitations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "invitations_expire_after_creation" CHECK ("expiresAt" > "createdAt"),
    CONSTRAINT "invitations_acceptance_is_whole" CHECK (("acceptedAt" IS NULL) = ("acceptedById" IS NULL)),
    CONSTRAINT "invitations_accepted_or_revoked" CHECK ("acceptedAt" IS NULL OR "revokedAt" IS NULL)
);

CREATE UNIQUE INDEX "invitations_tokenHash_key" ON "invitations"("tokenHash");
CREATE INDEX "invitations_fleetId_createdAt_idx" ON "invitations"("fleetId", "createdAt");

ALTER TABLE "invitations" ADD CONSTRAINT "invitations_fleetId_fkey" FOREIGN KEY ("fleetId") REFERENCES "fleets"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_acceptedById_fkey" FOREIGN KEY ("acceptedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TRIGGER "invitations_facts_are_fixed" BEFORE UPDATE ON "invitations"
  FOR EACH ROW EXECUTE FUNCTION "freeze_facts_except"('acceptedAt', 'acceptedById', 'revokedAt', 'updatedAt');
CREATE TRIGGER "invitations_timestamps_are_maintained" BEFORE UPDATE ON "invitations"
  FOR EACH ROW EXECUTE FUNCTION "maintain_row_timestamps"();
CREATE TRIGGER "invitations_are_not_deleted" BEFORE DELETE ON "invitations"
  FOR EACH ROW EXECUTE FUNCTION "refuse_row_change"('Invitations cannot be deleted; revoke them instead');
CREATE TRIGGER "invitations_refuse_truncate" BEFORE TRUNCATE ON "invitations"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

ALTER TABLE "invitations" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "fleet_rows" ON "invitations"
  USING ("fleetId" = (SELECT "current_fleet"()))
  WITH CHECK ("fleetId" = (SELECT "current_fleet"()));

-- Whoever holds the link reads what it offers before any fleet is entered.
CREATE FUNCTION "invitation_by_token_hash"(p_hash text)
RETURNS TABLE (
  id uuid,
  "fleetId" uuid,
  role "Role",
  "expiresAt" timestamptz,
  "acceptedAt" timestamptz,
  "revokedAt" timestamptz,
  "fleetName" text,
  "inviterName" text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT i.id, i."fleetId", i.role, i."expiresAt", i."acceptedAt", i."revokedAt",
         f.name, u.name
    FROM "invitations" i
    JOIN "fleets" f ON f.id = i."fleetId"
    JOIN "users" u ON u.id = i."createdById"
   WHERE i."tokenHash" = p_hash
$$;

-- ----------------------------------------------------------- Password resets

CREATE TABLE "password_resets" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_resets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "password_resets_expire_after_creation" CHECK ("expiresAt" > "createdAt")
);

CREATE UNIQUE INDEX "password_resets_tokenHash_key" ON "password_resets"("tokenHash");
CREATE INDEX "password_resets_userId_idx" ON "password_resets"("userId");

ALTER TABLE "password_resets" ADD CONSTRAINT "password_resets_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TRIGGER "password_resets_created_at_is_fixed" BEFORE UPDATE ON "password_resets"
  FOR EACH ROW EXECUTE FUNCTION "freeze_created_at"();

CREATE TRIGGER "platform_operators_created_at_is_fixed" BEFORE UPDATE ON "platform_operators"
  FOR EACH ROW EXECUTE FUNCTION "freeze_created_at"();
CREATE TRIGGER "platform_operators_refuse_truncate" BEFORE TRUNCATE ON "platform_operators"
  FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_truncate"();

-- ------------------------------------------------------ The operator's console

-- Every fleet, with what an operator needs to sell and collect: its size,
-- when it last wrote, what it says it paid and who runs it.
CREATE FUNCTION "platform_fleets"()
RETURNS TABLE (
  id uuid,
  name text,
  reference text,
  status "FleetStatus",
  "trialEndsAt" timestamptz,
  "paidThroughOn" date,
  "createdAt" timestamptz,
  "contactPhone" text,
  "motorcyclesInService" integer,
  "lastEntryAt" timestamptz,
  "declaredPayments" integer,
  managers jsonb
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM "refuse_unless_platform_operator"();
  RETURN QUERY
  SELECT f.id, f.name, f.reference, f.status, f."trialEndsAt", f."paidThroughOn",
         f."createdAt", f."contactPhone",
         (SELECT count(*)::integer FROM "motorcycles" m
           WHERE m."fleetId" = f.id
             AND m."enteredServiceOn" IS NOT NULL
             AND m."enteredServiceOn" <= current_date
             AND (m."leftServiceOn" IS NULL OR m."leftServiceOn" >= current_date)),
         greatest(
           (SELECT max(r."createdAt") FROM "revenues" r WHERE r."fleetId" = f.id),
           (SELECT max(e."createdAt") FROM "expenses" e WHERE e."fleetId" = f.id)
         ),
         (SELECT count(*)::integer FROM "subscription_payments" p
           WHERE p."fleetId" = f.id AND p.status = 'DECLARED'),
         coalesce((
           SELECT jsonb_agg(jsonb_build_object('name', u.name, 'username', u.username, 'email', u.email)
                            ORDER BY ms."createdAt")
             FROM "memberships" ms
             JOIN "users" u ON u.id = ms."userId"
            WHERE ms."fleetId" = f.id
              AND ms."isActive" AND u."isActive"
              AND ms.role IN ('MANAGER', 'MANAGER_PARTNER')
         ), '[]'::jsonb)
    FROM "fleets" f
   ORDER BY f."createdAt" DESC;
END;
$$;

-- Every payment across fleets, newest first, with the fleet it is for.
CREATE FUNCTION "platform_payments"()
RETURNS TABLE (
  id uuid,
  "fleetId" uuid,
  "fleetName" text,
  "fleetReference" text,
  status text,
  method text,
  amount integer,
  "currencyCode" text,
  months integer,
  plan text,
  "paidOn" date,
  "payerReference" text,
  "coversFrom" date,
  "coversThrough" date,
  "receiptNumber" text,
  "decidedAt" timestamptz,
  note text,
  "createdAt" timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM "refuse_unless_platform_operator"();
  RETURN QUERY
  SELECT p.id, p."fleetId", f.name, f.reference, p.status, p.method, p.amount,
         p."currencyCode", p.months, p.plan, p."paidOn", p."payerReference",
         p."coversFrom", p."coversThrough", p."receiptNumber", p."decidedAt",
         p.note, p."createdAt"
    FROM "subscription_payments" p
    JOIN "fleets" f ON f.id = p."fleetId"
   ORDER BY p."createdAt" DESC;
END;
$$;
