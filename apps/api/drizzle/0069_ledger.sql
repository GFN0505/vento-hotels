CREATE TYPE "public"."journal_source" AS ENUM('manual', 'opening', 'reversal');--> statement-breakpoint
CREATE TYPE "public"."journal_status" AS ENUM('draft', 'pending_approval', 'posted', 'discarded');--> statement-breakpoint
CREATE TYPE "public"."ledger_account_role" AS ENUM('suspense', 'guest_ledger', 'city_ledger_control', 'deposits_control', 'retained_earnings');--> statement-breakpoint
CREATE TYPE "public"."ledger_account_type" AS ENUM('asset', 'liability', 'equity', 'income', 'expense');--> statement-breakpoint
CREATE TYPE "public"."ledger_department" AS ENUM('rooms', 'food', 'beverage', 'events', 'laundry', 'spa', 'other_operated', 'admin', 'sales_marketing', 'maintenance', 'utilities');--> statement-breakpoint
CREATE TYPE "public"."ledger_mapping_kind" AS ENUM('charge_code', 'tax', 'payment_method', 'bank_account', 'pos_terminal', 'city_ledger', 'deposits');--> statement-breakpoint
CREATE TYPE "public"."ledger_period_status" AS ENUM('open', 'locked');--> statement-breakpoint
ALTER TYPE "public"."approval_kind" ADD VALUE 'manual_journal';--> statement-breakpoint
CREATE TABLE "ledger_accounts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"number" text NOT NULL,
	"name" text NOT NULL,
	"type" "ledger_account_type" NOT NULL,
	"department" "ledger_department",
	"role" "ledger_account_role",
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_accounts_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "ledger_accounts_entity_id_id_unique" UNIQUE("entity_id","id"),
	CONSTRAINT "ledger_accounts_number_unique" UNIQUE("entity_id","number"),
	CONSTRAINT "ledger_accounts_number" CHECK ("ledger_accounts"."number" ~ '^[0-9]{4}$'),
	CONSTRAINT "ledger_accounts_name" CHECK (char_length("ledger_accounts"."name") between 2 and 80),
	CONSTRAINT "ledger_accounts_role_active" CHECK ("ledger_accounts"."role" is null or "ledger_accounts"."archived_at" is null)
);
--> statement-breakpoint
CREATE TABLE "ledger_journal_counters" (
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"month" char(7) NOT NULL,
	"next_number" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_journal_counters_entity_id_month_pk" PRIMARY KEY("entity_id","month"),
	CONSTRAINT "ledger_journal_counters_month" CHECK ("ledger_journal_counters"."month" ~ '^[0-9]{4}-[0-9]{2}$')
);
--> statement-breakpoint
CREATE TABLE "ledger_journal_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"journal_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"account_id" uuid NOT NULL,
	"property_id" uuid,
	"department" "ledger_department",
	"debit" numeric(14, 2) DEFAULT '0' NOT NULL,
	"credit" numeric(14, 2) DEFAULT '0' NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"memo" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_journal_lines_line_unique" UNIQUE("journal_id","line_no"),
	CONSTRAINT "ledger_journal_lines_one_side" CHECK (("ledger_journal_lines"."debit" > 0 and "ledger_journal_lines"."credit" = 0) or ("ledger_journal_lines"."credit" > 0 and "ledger_journal_lines"."debit" = 0)),
	CONSTRAINT "ledger_journal_lines_naira" CHECK ("ledger_journal_lines"."currency" = 'NGN'),
	CONSTRAINT "ledger_journal_lines_memo" CHECK ("ledger_journal_lines"."memo" is null or char_length("ledger_journal_lines"."memo") <= 200)
);
--> statement-breakpoint
CREATE TABLE "ledger_journals" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"number" text,
	"date" date NOT NULL,
	"source" "journal_source" NOT NULL,
	"status" "journal_status" DEFAULT 'draft' NOT NULL,
	"memo" text NOT NULL,
	"total_debit" numeric(14, 2) DEFAULT '0' NOT NULL,
	"total_credit" numeric(14, 2) DEFAULT '0' NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"reverses_id" uuid,
	"reason" text,
	"approval_id" uuid,
	"import_job_id" uuid,
	"drafted_by_member_id" uuid,
	"drafted_by_name" text NOT NULL,
	"approved_by_member_id" uuid,
	"approved_by_name" text,
	"posted_at" timestamp with time zone,
	"rejected_by_name" text,
	"reject_comment" text,
	"rejected_at" timestamp with time zone,
	"idempotency_key" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_journals_entity_id_id_unique" UNIQUE("entity_id","id"),
	CONSTRAINT "ledger_journals_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "ledger_journals_memo" CHECK (char_length("ledger_journals"."memo") between 1 and 200),
	CONSTRAINT "ledger_journals_naira" CHECK ("ledger_journals"."currency" = 'NGN'),
	CONSTRAINT "ledger_journals_posted" CHECK (("ledger_journals"."status" = 'posted') = ("ledger_journals"."number" is not null and "ledger_journals"."posted_at" is not null)),
	CONSTRAINT "ledger_journals_balanced" CHECK ("ledger_journals"."status" <> 'posted' or ("ledger_journals"."total_debit" = "ledger_journals"."total_credit" and "ledger_journals"."total_debit" > 0)),
	CONSTRAINT "ledger_journals_reversal" CHECK (("ledger_journals"."source" = 'reversal') = ("ledger_journals"."reverses_id" is not null)
        and ("ledger_journals"."reverses_id" is null or "ledger_journals"."reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "ledger_mappings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"kind" "ledger_mapping_kind" NOT NULL,
	"key" text NOT NULL,
	"property_id" uuid,
	"account_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_mappings_item_unique" UNIQUE("entity_id","kind","key")
);
--> statement-breakpoint
CREATE TABLE "ledger_periods" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"month" char(7) NOT NULL,
	"status" "ledger_period_status" NOT NULL,
	"locked_at" timestamp with time zone,
	"locked_by_member_id" uuid,
	"locked_by_name" text,
	"reopened_at" timestamp with time zone,
	"reopened_by_member_id" uuid,
	"reopened_by_name" text,
	"reopen_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_periods_month_unique" UNIQUE("entity_id","month"),
	CONSTRAINT "ledger_periods_month" CHECK ("ledger_periods"."month" ~ '^[0-9]{4}-[0-9]{2}$'),
	CONSTRAINT "ledger_periods_locked" CHECK ("ledger_periods"."status" <> 'locked' or ("ledger_periods"."locked_at" is not null and "ledger_periods"."locked_by_name" is not null)),
	CONSTRAINT "ledger_periods_reopened" CHECK ("ledger_periods"."reopened_at" is null or ("ledger_periods"."reopened_by_name" is not null and "ledger_periods"."reopen_reason" is not null))
);
--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_journal_counters" ADD CONSTRAINT "ledger_journal_counters_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_journal_counters" ADD CONSTRAINT "ledger_journal_counters_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_journal_lines" ADD CONSTRAINT "ledger_journal_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_journal_lines" ADD CONSTRAINT "ledger_journal_lines_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_journal_lines" ADD CONSTRAINT "ledger_journal_lines_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_journal_lines" ADD CONSTRAINT "ledger_journal_lines_journal_fk" FOREIGN KEY ("entity_id","journal_id") REFERENCES "public"."ledger_journals"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_journal_lines" ADD CONSTRAINT "ledger_journal_lines_account_fk" FOREIGN KEY ("entity_id","account_id") REFERENCES "public"."ledger_accounts"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_journals" ADD CONSTRAINT "ledger_journals_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_journals" ADD CONSTRAINT "ledger_journals_reverses_id_ledger_journals_id_fk" FOREIGN KEY ("reverses_id") REFERENCES "public"."ledger_journals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_journals" ADD CONSTRAINT "ledger_journals_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_mappings" ADD CONSTRAINT "ledger_mappings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_mappings" ADD CONSTRAINT "ledger_mappings_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_mappings" ADD CONSTRAINT "ledger_mappings_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_mappings" ADD CONSTRAINT "ledger_mappings_account_fk" FOREIGN KEY ("entity_id","account_id") REFERENCES "public"."ledger_accounts"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_periods" ADD CONSTRAINT "ledger_periods_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_periods" ADD CONSTRAINT "ledger_periods_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ledger_accounts_organization_id_entity_id_index" ON "ledger_accounts" USING btree ("organization_id","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_accounts_active_name_unique" ON "ledger_accounts" USING btree ("entity_id",lower("name")) WHERE "ledger_accounts"."archived_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_accounts_role_unique" ON "ledger_accounts" USING btree ("entity_id","role") WHERE "ledger_accounts"."role" is not null;--> statement-breakpoint
CREATE INDEX "ledger_journal_counters_organization_id_index" ON "ledger_journal_counters" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "ledger_journal_lines_organization_id_entity_id_index" ON "ledger_journal_lines" USING btree ("organization_id","entity_id");--> statement-breakpoint
CREATE INDEX "ledger_journal_lines_journal_id_index" ON "ledger_journal_lines" USING btree ("journal_id");--> statement-breakpoint
CREATE INDEX "ledger_journal_lines_account_id_index" ON "ledger_journal_lines" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "ledger_journal_lines_property_id_index" ON "ledger_journal_lines" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "ledger_journals_organization_id_entity_id_date_index" ON "ledger_journals" USING btree ("organization_id","entity_id","date");--> statement-breakpoint
CREATE INDEX "ledger_journals_entity_id_status_index" ON "ledger_journals" USING btree ("entity_id","status");--> statement-breakpoint
CREATE INDEX "ledger_journals_reverses_id_index" ON "ledger_journals" USING btree ("reverses_id");--> statement-breakpoint
CREATE INDEX "ledger_journals_approval_id_index" ON "ledger_journals" USING btree ("approval_id");--> statement-breakpoint
CREATE INDEX "ledger_journals_import_job_id_index" ON "ledger_journals" USING btree ("import_job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_journals_number_unique" ON "ledger_journals" USING btree ("entity_id","number") WHERE "ledger_journals"."number" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_journals_reversed_once" ON "ledger_journals" USING btree ("reverses_id") WHERE "ledger_journals"."reverses_id" is not null and "ledger_journals"."status" <> 'discarded';--> statement-breakpoint
CREATE INDEX "ledger_mappings_organization_id_entity_id_index" ON "ledger_mappings" USING btree ("organization_id","entity_id");--> statement-breakpoint
CREATE INDEX "ledger_mappings_account_id_index" ON "ledger_mappings" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "ledger_mappings_property_id_index" ON "ledger_mappings" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "ledger_periods_organization_id_entity_id_index" ON "ledger_periods" USING btree ("organization_id","entity_id");--> statement-breakpoint
-- Posted journals are append-only (decision 0004): once posted, a journal is never changed or
-- deleted (a correction is a reversing journal). No journal is ever deleted: a draft is discarded.
CREATE FUNCTION ledger_journals_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'DELETE on ledger_journals is not allowed: discard a draft, reverse a posted journal.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'posted' OR OLD.status = 'discarded' THEN
    RAISE EXCEPTION 'UPDATE on a % journal is not allowed: write a reversing journal instead.', OLD.status
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER ledger_journals_guard BEFORE UPDATE OR DELETE ON "ledger_journals"
  FOR EACH ROW EXECUTE FUNCTION ledger_journals_guard();
--> statement-breakpoint
-- A journal's lines change only while it is a draft: never once it waits for approval or posts.
CREATE FUNCTION ledger_journal_lines_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  parent_status journal_status;
BEGIN
  SELECT status INTO parent_status FROM ledger_journals
    WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.journal_id ELSE NEW.journal_id END;
  IF parent_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION '% on the lines of a % journal is not allowed.', TG_OP, parent_status
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.journal_id <> OLD.journal_id THEN
    RAISE EXCEPTION 'A line can''t move to another journal.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER ledger_journal_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON "ledger_journal_lines"
  FOR EACH ROW EXECUTE FUNCTION ledger_journal_lines_guard();
--> statement-breakpoint
-- Every posted journal balances: its lines' debits equal their credits and its stored totals, with
-- at least two lines. Checked at commit, so a journal and its lines can be written in any order.
CREATE FUNCTION ledger_journal_balanced() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  debits numeric(14, 2);
  credits numeric(14, 2);
  lines integer;
BEGIN
  SELECT coalesce(sum(debit), 0), coalesce(sum(credit), 0), count(*)
    INTO debits, credits, lines
    FROM ledger_journal_lines WHERE journal_id = NEW.id;
  IF lines < 2 OR debits <> credits OR debits <> NEW.total_debit OR credits <> NEW.total_credit THEN
    RAISE EXCEPTION 'Journal % does not balance: debits %, credits %, % lines.', NEW.id, debits, credits, lines
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER ledger_journal_balanced AFTER INSERT OR UPDATE ON "ledger_journals"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.status = 'posted') EXECUTE FUNCTION ledger_journal_balanced();
