CREATE TYPE "public"."import_kind" AS ENUM('bank_statement', 'terminal_report');--> statement-breakpoint
CREATE TYPE "public"."import_row_status" AS ENUM('valid', 'invalid', 'skipped', 'duplicate', 'applied', 'undone');--> statement-breakpoint
CREATE TYPE "public"."import_status" AS ENUM('uploaded', 'validated', 'previewed', 'applied', 'undone', 'failed');--> statement-breakpoint
CREATE TYPE "public"."payment_match_how" AS ENUM('auto', 'accepted', 'manual');--> statement-breakpoint
CREATE TYPE "public"."payment_match_kind" AS ENUM('transfer', 'pos');--> statement-breakpoint
CREATE TYPE "public"."payment_match_rule" AS ENUM('reference', 'rrn', 'name');--> statement-breakpoint
CREATE TYPE "public"."set_aside_category" AS ENUM('other_income', 'not_hotel', 'terminal_settlement');--> statement-breakpoint
CREATE TYPE "public"."statement_line_kind" AS ENUM('bank', 'terminal');--> statement-breakpoint
CREATE TYPE "public"."statement_line_status" AS ENUM('unmatched', 'matched', 'set_aside', 'undone');--> statement-breakpoint
CREATE TABLE "import_jobs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"kind" "import_kind" NOT NULL,
	"bank_account_id" uuid,
	"provider" text,
	"status" "import_status" DEFAULT 'uploaded' NOT NULL,
	"file_name" text NOT NULL,
	"file_key" text,
	"file_hash" text NOT NULL,
	"headers" jsonb NOT NULL,
	"mapping" jsonb,
	"mapping_remembered" boolean DEFAULT false NOT NULL,
	"headers_changed" boolean DEFAULT false NOT NULL,
	"row_count" integer DEFAULT 0 NOT NULL,
	"valid_count" integer DEFAULT 0 NOT NULL,
	"error_count" integer DEFAULT 0 NOT NULL,
	"counts" jsonb,
	"skipped_rows" jsonb,
	"progress" integer DEFAULT 0 NOT NULL,
	"result" jsonb,
	"applied_at" timestamp with time zone,
	"undone_at" timestamp with time zone,
	"undo_reason" text,
	"undone_by_name" text,
	"file_purged_at" timestamp with time zone,
	"created_by_member_id" uuid NOT NULL,
	"created_by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_jobs_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "import_jobs_source" CHECK (("import_jobs"."kind" = 'bank_statement') = ("import_jobs"."bank_account_id" is not null) and ("import_jobs"."kind" = 'terminal_report') = ("import_jobs"."provider" is not null))
);
--> statement-breakpoint
CREATE TABLE "import_rows" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"raw" jsonb,
	"normalized" jsonb,
	"status" "import_row_status" NOT NULL,
	"errors" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_rows_job_row_unique" UNIQUE("job_id","row_number")
);
--> statement-breakpoint
CREATE TABLE "matching_settings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"date_window_days" integer DEFAULT 2 NOT NULL,
	"pos_fee_max_percent" numeric(5, 2) DEFAULT '0.50' NOT NULL,
	"flag_after_days" integer DEFAULT 2 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "matching_settings_property_unique" UNIQUE("property_id"),
	CONSTRAINT "matching_settings_window" CHECK ("matching_settings"."date_window_days" between 0 and 7),
	CONSTRAINT "matching_settings_fee" CHECK ("matching_settings"."pos_fee_max_percent" between 0 and 5),
	CONSTRAINT "matching_settings_flag" CHECK ("matching_settings"."flag_after_days" between 1 and 30)
);
--> statement-breakpoint
CREATE TABLE "payment_match_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"match_id" uuid NOT NULL,
	"statement_line_id" uuid NOT NULL,
	"released_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payment_matches" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"kind" "payment_match_kind" NOT NULL,
	"how" "payment_match_how" NOT NULL,
	"rule" "payment_match_rule",
	"import_job_id" uuid,
	"by_member_id" uuid NOT NULL,
	"by_name" text NOT NULL,
	"business_date" date NOT NULL,
	"out_of_window_reason" text,
	"unmatched_at" timestamp with time zone,
	"unmatched_by_member_id" uuid,
	"unmatched_by_name" text,
	"unmatch_reason" text,
	"unmatch_business_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_matches_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "payment_matches_rule" CHECK (("payment_matches"."how" = 'auto') = ("payment_matches"."rule" is not null))
);
--> statement-breakpoint
CREATE TABLE "statement_line_set_asides" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"statement_line_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"category" "set_aside_category" NOT NULL,
	"pos_terminal_id" uuid,
	"settlement_date" date,
	"settled_total" numeric(14, 2),
	"reason" text,
	"auto" boolean DEFAULT false NOT NULL,
	"import_job_id" uuid,
	"by_member_id" uuid NOT NULL,
	"by_name" text NOT NULL,
	"business_date" date NOT NULL,
	"released_at" timestamp with time zone,
	"released_by_member_id" uuid,
	"released_by_name" text,
	"release_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "statement_line_set_asides_settlement_fields" CHECK (("statement_line_set_asides"."category" = 'terminal_settlement') = ("statement_line_set_asides"."pos_terminal_id" is not null and "statement_line_set_asides"."settlement_date" is not null)),
	CONSTRAINT "statement_line_set_asides_reason" CHECK ("statement_line_set_asides"."auto" or "statement_line_set_asides"."category" = 'terminal_settlement' or "statement_line_set_asides"."reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "statement_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"kind" "statement_line_kind" NOT NULL,
	"bank_account_id" uuid,
	"pos_terminal_id" uuid,
	"property_id" uuid,
	"import_job_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"line_date" date NOT NULL,
	"line_time" time,
	"value_date" date,
	"currency" char(3) NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"fee" numeric(14, 2),
	"settled_amount" numeric(14, 2),
	"narration" text NOT NULL,
	"reference" text,
	"rrn" text,
	"balance_after" numeric(14, 2),
	"fingerprint" text NOT NULL,
	"status" "statement_line_status" DEFAULT 'unmatched' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "statement_lines_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "statement_lines_kind" CHECK (("statement_lines"."kind" = 'bank' and "statement_lines"."bank_account_id" is not null and "statement_lines"."pos_terminal_id" is null)
        or ("statement_lines"."kind" = 'terminal' and "statement_lines"."pos_terminal_id" is not null and "statement_lines"."property_id" is not null and "statement_lines"."rrn" is not null)),
	CONSTRAINT "statement_lines_amount" CHECK ("statement_lines"."amount" > 0),
	CONSTRAINT "statement_lines_currency" CHECK ("statement_lines"."currency" in ('NGN','USD','GBP','EUR'))
);
--> statement-breakpoint
CREATE TABLE "statement_mappings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"kind" "import_kind" NOT NULL,
	"bank_account_key" uuid NOT NULL,
	"provider" text NOT NULL,
	"headers" jsonb NOT NULL,
	"fields" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "statement_mappings_source_unique" UNIQUE("organization_id","kind","bank_account_key","provider")
);
--> statement-breakpoint
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_bank_account_fk" FOREIGN KEY ("organization_id","bank_account_id") REFERENCES "public"."bank_accounts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_rows" ADD CONSTRAINT "import_rows_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_rows" ADD CONSTRAINT "import_rows_job_fk" FOREIGN KEY ("organization_id","job_id") REFERENCES "public"."import_jobs"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matching_settings" ADD CONSTRAINT "matching_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matching_settings" ADD CONSTRAINT "matching_settings_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_match_lines" ADD CONSTRAINT "payment_match_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_match_lines" ADD CONSTRAINT "payment_match_lines_match_fk" FOREIGN KEY ("organization_id","match_id") REFERENCES "public"."payment_matches"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_match_lines" ADD CONSTRAINT "payment_match_lines_line_fk" FOREIGN KEY ("organization_id","statement_line_id") REFERENCES "public"."statement_lines"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_matches" ADD CONSTRAINT "payment_matches_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_matches" ADD CONSTRAINT "payment_matches_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_matches" ADD CONSTRAINT "payment_matches_payment_fk" FOREIGN KEY ("property_id","payment_id") REFERENCES "public"."payments"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_line_set_asides" ADD CONSTRAINT "statement_line_set_asides_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_line_set_asides" ADD CONSTRAINT "statement_line_set_asides_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_line_set_asides" ADD CONSTRAINT "statement_line_set_asides_line_fk" FOREIGN KEY ("organization_id","statement_line_id") REFERENCES "public"."statement_lines"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_lines" ADD CONSTRAINT "statement_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_lines" ADD CONSTRAINT "statement_lines_job_fk" FOREIGN KEY ("organization_id","import_job_id") REFERENCES "public"."import_jobs"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_lines" ADD CONSTRAINT "statement_lines_bank_account_fk" FOREIGN KEY ("organization_id","bank_account_id") REFERENCES "public"."bank_accounts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_lines" ADD CONSTRAINT "statement_lines_terminal_fk" FOREIGN KEY ("property_id","pos_terminal_id") REFERENCES "public"."pos_terminals"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_mappings" ADD CONSTRAINT "statement_mappings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "import_jobs_organization_id_kind_file_hash_index" ON "import_jobs" USING btree ("organization_id","kind","file_hash");--> statement-breakpoint
CREATE INDEX "import_jobs_organization_id_property_id_created_at_index" ON "import_jobs" USING btree ("organization_id","property_id","created_at");--> statement-breakpoint
CREATE INDEX "import_rows_organization_id_index" ON "import_rows" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "matching_settings_organization_id_index" ON "matching_settings" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "payment_match_lines_match_id_index" ON "payment_match_lines" USING btree ("match_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_match_lines_active_line" ON "payment_match_lines" USING btree ("statement_line_id") WHERE "payment_match_lines"."released_at" is null;--> statement-breakpoint
CREATE INDEX "payment_matches_organization_id_property_id_business_date_index" ON "payment_matches" USING btree ("organization_id","property_id","business_date");--> statement-breakpoint
CREATE INDEX "payment_matches_import_job_id_index" ON "payment_matches" USING btree ("import_job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_matches_active_payment" ON "payment_matches" USING btree ("payment_id") WHERE "payment_matches"."unmatched_at" is null;--> statement-breakpoint
CREATE INDEX "statement_line_set_asides_organization_id_property_id_index" ON "statement_line_set_asides" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "statement_line_set_asides_import_job_id_index" ON "statement_line_set_asides" USING btree ("import_job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "statement_line_set_asides_active_line" ON "statement_line_set_asides" USING btree ("statement_line_id") WHERE "statement_line_set_asides"."released_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "statement_line_set_asides_settlement" ON "statement_line_set_asides" USING btree ("pos_terminal_id","settlement_date") WHERE "statement_line_set_asides"."category" = 'terminal_settlement' and "statement_line_set_asides"."released_at" is null;--> statement-breakpoint
CREATE INDEX "statement_lines_organization_id_bank_account_id_status_index" ON "statement_lines" USING btree ("organization_id","bank_account_id","status");--> statement-breakpoint
CREATE INDEX "statement_lines_organization_id_pos_terminal_id_line_date_index" ON "statement_lines" USING btree ("organization_id","pos_terminal_id","line_date");--> statement-breakpoint
CREATE INDEX "statement_lines_organization_id_property_id_status_index" ON "statement_lines" USING btree ("organization_id","property_id","status");--> statement-breakpoint
CREATE INDEX "statement_lines_import_job_id_index" ON "statement_lines" USING btree ("import_job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "statement_lines_fingerprint_unique" ON "statement_lines" USING btree ("organization_id","fingerprint") WHERE "statement_lines"."status" <> 'undone';--> statement-breakpoint
CREATE UNIQUE INDEX "statement_lines_rrn_unique" ON "statement_lines" USING btree ("pos_terminal_id","rrn") WHERE "statement_lines"."kind" = 'terminal' and "statement_lines"."status" <> 'undone';--> statement-breakpoint
-- Evidence is kept (decision 0004): a statement line changes only its status; a match, a match line
-- and a set aside only take their release, once. Nothing here is ever deleted. Arguments name the
-- columns that may change: a leading ~ changes freely, the others go from null to a value once.
CREATE OR REPLACE FUNCTION vento_set_once() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  o jsonb;
  n jsonb;
  col text;
  field text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% rows can''t be deleted.', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
  END IF;
  o := to_jsonb(OLD) - 'updated_at';
  n := to_jsonb(NEW) - 'updated_at';
  FOREACH col IN ARRAY TG_ARGV LOOP
    field := ltrim(col, '~');
    IF left(col, 1) <> '~' AND (o -> field) <> 'null'::jsonb AND (n -> field) IS DISTINCT FROM (o -> field) THEN
      RAISE EXCEPTION '%.% is set once.', TG_TABLE_NAME, field USING ERRCODE = 'restrict_violation';
    END IF;
    o := o - field;
    n := n - field;
  END LOOP;
  IF o <> n THEN
    RAISE EXCEPTION 'Only the release of a % row can change.', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER statement_lines_guard BEFORE UPDATE OR DELETE ON "statement_lines"
  FOR EACH ROW EXECUTE FUNCTION vento_set_once('~status');--> statement-breakpoint
CREATE TRIGGER payment_matches_guard BEFORE UPDATE OR DELETE ON "payment_matches"
  FOR EACH ROW EXECUTE FUNCTION vento_set_once('unmatched_at', 'unmatched_by_member_id',
    'unmatched_by_name', 'unmatch_reason', 'unmatch_business_date');--> statement-breakpoint
CREATE TRIGGER payment_match_lines_guard BEFORE UPDATE OR DELETE ON "payment_match_lines"
  FOR EACH ROW EXECUTE FUNCTION vento_set_once('released_at');--> statement-breakpoint
CREATE TRIGGER statement_line_set_asides_guard BEFORE UPDATE OR DELETE ON "statement_line_set_asides"
  FOR EACH ROW EXECUTE FUNCTION vento_set_once('released_at', 'released_by_member_id',
    'released_by_name', 'release_reason');--> statement-breakpoint
-- Every hotel starts with the default matching settings (±2 days, 0.50%, flag after 2 days).
INSERT INTO "matching_settings" ("organization_id", "property_id")
  SELECT "organization_id", "id" FROM "properties"
  ON CONFLICT ("property_id") DO NOTHING;
