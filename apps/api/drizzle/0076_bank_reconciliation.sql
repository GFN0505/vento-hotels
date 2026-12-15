CREATE TYPE "public"."bank_balance_source" AS ENUM('import', 'typed');--> statement-breakpoint
CREATE TYPE "public"."bank_link_how" AS ENUM('accepted', 'manual');--> statement-breakpoint
CREATE TYPE "public"."bank_link_kind" AS ENUM('bill_payment', 'top_up', 'bank_charge');--> statement-breakpoint
CREATE TYPE "public"."statement_line_direction" AS ENUM('in', 'out');--> statement-breakpoint
ALTER TYPE "public"."journal_source" ADD VALUE 'bank_charge';--> statement-breakpoint
ALTER TYPE "public"."journal_source" ADD VALUE 'card_settlement';--> statement-breakpoint
ALTER TYPE "public"."ledger_mapping_kind" ADD VALUE 'card_fees';--> statement-breakpoint
CREATE TABLE "bank_line_links" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"statement_line_id" uuid NOT NULL,
	"kind" "bank_link_kind" NOT NULL,
	"bill_payment_id" uuid,
	"petty_cash_entry_id" uuid,
	"account_id" uuid,
	"property_id" uuid,
	"journal_id" uuid,
	"how" "bank_link_how",
	"out_of_window_reason" text,
	"by_member_id" uuid NOT NULL,
	"by_name" text NOT NULL,
	"released_at" timestamp with time zone,
	"released_by_member_id" uuid,
	"released_by_name" text,
	"release_reason" text,
	"release_journal_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_line_links_kind" CHECK (case "bank_line_links"."kind"
        when 'bill_payment' then "bank_line_links"."bill_payment_id" is not null and "bank_line_links"."petty_cash_entry_id" is null and "bank_line_links"."journal_id" is null and "bank_line_links"."how" is not null
        when 'top_up' then "bank_line_links"."petty_cash_entry_id" is not null and "bank_line_links"."bill_payment_id" is null and "bank_line_links"."journal_id" is null and "bank_line_links"."how" is not null
        else "bank_line_links"."journal_id" is not null and "bank_line_links"."account_id" is not null and "bank_line_links"."property_id" is not null
          and "bank_line_links"."bill_payment_id" is null and "bank_line_links"."petty_cash_entry_id" is null and "bank_line_links"."how" is null end),
	CONSTRAINT "bank_line_links_release" CHECK ("bank_line_links"."released_at" is null or ("bank_line_links"."released_by_name" is not null and "bank_line_links"."release_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "bank_reconciliations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"month" text NOT NULL,
	"ledger_account_id" uuid NOT NULL,
	"closing_balance" numeric(14, 2) NOT NULL,
	"ledger_balance" numeric(14, 2) NOT NULL,
	"figures" jsonb NOT NULL,
	"signed_by_member_id" uuid NOT NULL,
	"signed_by_name" text NOT NULL,
	"signed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_reconciliations_month_unique" UNIQUE("bank_account_id","month"),
	CONSTRAINT "bank_reconciliations_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "bank_reconciliations_month" CHECK ("bank_reconciliations"."month" ~ '^[0-9]{4}-[0-9]{2}$')
);
--> statement-breakpoint
CREATE TABLE "bank_statement_balances" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"month" text NOT NULL,
	"balance_date" date NOT NULL,
	"balance" numeric(14, 2) NOT NULL,
	"source" "bank_balance_source" NOT NULL,
	"import_job_id" uuid,
	"by_member_id" uuid NOT NULL,
	"by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_statement_balances_month" CHECK ("bank_statement_balances"."month" ~ '^[0-9]{4}-[0-9]{2}$'),
	CONSTRAINT "bank_statement_balances_date" CHECK (to_char("bank_statement_balances"."balance_date", 'YYYY-MM') = "bank_statement_balances"."month"),
	CONSTRAINT "bank_statement_balances_source" CHECK (("bank_statement_balances"."source" = 'import') = ("bank_statement_balances"."import_job_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "statement_line_set_asides" ADD COLUMN "journal_id" uuid;--> statement-breakpoint
ALTER TABLE "statement_line_set_asides" ADD COLUMN "release_journal_id" uuid;--> statement-breakpoint
ALTER TABLE "statement_lines" ADD COLUMN "direction" "statement_line_direction" DEFAULT 'in' NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_line_links" ADD CONSTRAINT "bank_line_links_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_line_links" ADD CONSTRAINT "bank_line_links_bank_fk" FOREIGN KEY ("entity_id","bank_account_id") REFERENCES "public"."bank_accounts"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_line_links" ADD CONSTRAINT "bank_line_links_line_fk" FOREIGN KEY ("organization_id","statement_line_id") REFERENCES "public"."statement_lines"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_line_links" ADD CONSTRAINT "bank_line_links_payment_fk" FOREIGN KEY ("bill_payment_id") REFERENCES "public"."bill_payments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_line_links" ADD CONSTRAINT "bank_line_links_top_up_fk" FOREIGN KEY ("petty_cash_entry_id") REFERENCES "public"."petty_cash_entries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_line_links" ADD CONSTRAINT "bank_line_links_account_fk" FOREIGN KEY ("entity_id","account_id") REFERENCES "public"."ledger_accounts"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_line_links" ADD CONSTRAINT "bank_line_links_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_line_links" ADD CONSTRAINT "bank_line_links_journal_fk" FOREIGN KEY ("entity_id","journal_id") REFERENCES "public"."ledger_journals"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_line_links" ADD CONSTRAINT "bank_line_links_release_journal_fk" FOREIGN KEY ("entity_id","release_journal_id") REFERENCES "public"."ledger_journals"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliations" ADD CONSTRAINT "bank_reconciliations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliations" ADD CONSTRAINT "bank_reconciliations_bank_fk" FOREIGN KEY ("entity_id","bank_account_id") REFERENCES "public"."bank_accounts"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliations" ADD CONSTRAINT "bank_reconciliations_ledger_account_fk" FOREIGN KEY ("entity_id","ledger_account_id") REFERENCES "public"."ledger_accounts"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_balances" ADD CONSTRAINT "bank_statement_balances_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_balances" ADD CONSTRAINT "bank_statement_balances_bank_fk" FOREIGN KEY ("organization_id","bank_account_id") REFERENCES "public"."bank_accounts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_balances" ADD CONSTRAINT "bank_statement_balances_job_fk" FOREIGN KEY ("organization_id","import_job_id") REFERENCES "public"."import_jobs"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_line_links_organization_id_bank_account_id_index" ON "bank_line_links" USING btree ("organization_id","bank_account_id");--> statement-breakpoint
CREATE INDEX "bank_line_links_statement_line_id_index" ON "bank_line_links" USING btree ("statement_line_id");--> statement-breakpoint
CREATE INDEX "bank_line_links_bill_payment_id_index" ON "bank_line_links" USING btree ("bill_payment_id");--> statement-breakpoint
CREATE INDEX "bank_line_links_petty_cash_entry_id_index" ON "bank_line_links" USING btree ("petty_cash_entry_id");--> statement-breakpoint
CREATE INDEX "bank_line_links_journal_id_index" ON "bank_line_links" USING btree ("journal_id");--> statement-breakpoint
CREATE INDEX "bank_line_links_account_id_index" ON "bank_line_links" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "bank_line_links_property_id_index" ON "bank_line_links" USING btree ("property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_line_links_active_line" ON "bank_line_links" USING btree ("statement_line_id") WHERE "bank_line_links"."released_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_line_links_active_payment" ON "bank_line_links" USING btree ("bill_payment_id") WHERE "bank_line_links"."released_at" is null and "bank_line_links"."bill_payment_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_line_links_active_top_up" ON "bank_line_links" USING btree ("petty_cash_entry_id") WHERE "bank_line_links"."released_at" is null and "bank_line_links"."petty_cash_entry_id" is not null;--> statement-breakpoint
CREATE INDEX "bank_reconciliations_organization_id_entity_id_index" ON "bank_reconciliations" USING btree ("organization_id","entity_id");--> statement-breakpoint
CREATE INDEX "bank_reconciliations_ledger_account_id_index" ON "bank_reconciliations" USING btree ("ledger_account_id");--> statement-breakpoint
CREATE INDEX "bank_statement_balances_organization_id_bank_account_id_month_index" ON "bank_statement_balances" USING btree ("organization_id","bank_account_id","month");--> statement-breakpoint
CREATE INDEX "bank_statement_balances_import_job_id_index" ON "bank_statement_balances" USING btree ("import_job_id");--> statement-breakpoint
CREATE INDEX "statement_line_set_asides_journal_id_index" ON "statement_line_set_asides" USING btree ("journal_id");--> statement-breakpoint
CREATE INDEX "statement_lines_organization_id_bank_account_id_line_date_index" ON "statement_lines" USING btree ("organization_id","bank_account_id","line_date");--> statement-breakpoint
ALTER TABLE "statement_lines" ADD CONSTRAINT "statement_lines_direction" CHECK ("statement_lines"."kind" = 'bank' or "statement_lines"."direction" = 'in');--> statement-breakpoint
-- A debit's link takes its release once (vento_set_once() from migration 0026); a closing balance
-- and a signed month never change (vento_forbid_update_delete() from migration 0000).
CREATE TRIGGER bank_line_links_guard BEFORE UPDATE OR DELETE ON "bank_line_links"
  FOR EACH ROW EXECUTE FUNCTION vento_set_once('released_at', 'released_by_member_id',
    'released_by_name', 'release_reason', 'release_journal_id');--> statement-breakpoint
CREATE TRIGGER bank_statement_balances_append_only BEFORE UPDATE OR DELETE ON "bank_statement_balances"
  FOR EACH ROW EXECUTE FUNCTION vento_forbid_update_delete();--> statement-breakpoint
CREATE TRIGGER bank_reconciliations_append_only BEFORE UPDATE OR DELETE ON "bank_reconciliations"
  FOR EACH ROW EXECUTE FUNCTION vento_forbid_update_delete();--> statement-breakpoint
-- A settlement takes its journal once, and its release the reversing journal (Stage 5 brick 7).
DROP TRIGGER statement_line_set_asides_guard ON "statement_line_set_asides";--> statement-breakpoint
CREATE TRIGGER statement_line_set_asides_guard BEFORE UPDATE OR DELETE ON "statement_line_set_asides"
  FOR EACH ROW EXECUTE FUNCTION vento_set_once('journal_id', 'released_at', 'released_by_member_id',
    'released_by_name', 'release_reason', 'release_journal_id');
