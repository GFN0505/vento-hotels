CREATE TYPE "public"."wht_authority" AS ENUM('nrs', 'state_irs');--> statement-breakpoint
CREATE TYPE "public"."tax_return_kind" AS ENUM('vat', 'consumption_tax', 'wht');--> statement-breakpoint
ALTER TYPE "public"."bank_link_kind" ADD VALUE 'tax_remittance';--> statement-breakpoint
ALTER TYPE "public"."journal_source" ADD VALUE 'tax_remittance';--> statement-breakpoint
CREATE TABLE "tax_due_rule_templates" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"kind" "tax_return_kind" NOT NULL,
	"state_code" char(2),
	"day" integer NOT NULL,
	"effective_from" date NOT NULL,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_due_rule_templates_day" CHECK ("tax_due_rule_templates"."day" between 1 and 31)
);
--> statement-breakpoint
CREATE TABLE "tax_due_rules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"kind" "tax_return_kind" NOT NULL,
	"state_code" char(2),
	"day" integer NOT NULL,
	"effective_from" date NOT NULL,
	"source" text NOT NULL,
	"verified_on" date,
	"verified_by_member_id" uuid,
	"verified_by_name" text,
	"verified_source" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_due_rules_day" CHECK ("tax_due_rules"."day" between 1 and 31),
	CONSTRAINT "tax_due_rules_verified" CHECK (("tax_due_rules"."verified_on" is null) = ("tax_due_rules"."verified_by_name" is null)
        and ("tax_due_rules"."verified_on" is null) = ("tax_due_rules"."verified_source" is null))
);
--> statement-breakpoint
CREATE TABLE "tax_remittances" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"return_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"paid_on" date NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"receipt_number" text NOT NULL,
	"receipt_key" text,
	"receipt_content_type" text,
	"journal_id" uuid NOT NULL,
	"by_member_id" uuid NOT NULL,
	"by_name" text NOT NULL,
	"reversed_at" timestamp with time zone,
	"reversed_by_member_id" uuid,
	"reversed_by_name" text,
	"reverse_reason" text,
	"reversal_journal_id" uuid,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_remittances_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "tax_remittances_amount" CHECK ("tax_remittances"."amount" > 0),
	CONSTRAINT "tax_remittances_naira" CHECK ("tax_remittances"."currency" = 'NGN'),
	CONSTRAINT "tax_remittances_receipt" CHECK (char_length("tax_remittances"."receipt_number") between 1 and 60),
	CONSTRAINT "tax_remittances_reversed" CHECK (("tax_remittances"."reversed_at" is null) = ("tax_remittances"."reversed_by_name" is null)
        and ("tax_remittances"."reversed_at" is null) = ("tax_remittances"."reverse_reason" is null)
        and ("tax_remittances"."reversed_at" is null) = ("tax_remittances"."reversal_journal_id" is null))
);
--> statement-breakpoint
CREATE TABLE "tax_returns" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"kind" "tax_return_kind" NOT NULL,
	"scope" text NOT NULL,
	"month" text NOT NULL,
	"account_id" uuid NOT NULL,
	"to_pay" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"figures" jsonb NOT NULL,
	"pre_go_live" boolean DEFAULT false NOT NULL,
	"reference" text,
	"filed_on" date NOT NULL,
	"filed_by_member_id" uuid NOT NULL,
	"filed_by_name" text NOT NULL,
	"filed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"unfiled_at" timestamp with time zone,
	"unfiled_by_member_id" uuid,
	"unfiled_by_name" text,
	"unfile_reason" text,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_returns_entity_id_id_unique" UNIQUE("entity_id","id"),
	CONSTRAINT "tax_returns_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "tax_returns_month" CHECK ("tax_returns"."month" ~ '^[0-9]{4}-[0-9]{2}$'),
	CONSTRAINT "tax_returns_scope" CHECK ("tax_returns"."scope" ~ '^(NRS|[A-Z]{2})$'),
	CONSTRAINT "tax_returns_scope_kind" CHECK ("tax_returns"."kind"::text <> 'vat' or "tax_returns"."scope" = 'NRS'),
	CONSTRAINT "tax_returns_to_pay" CHECK ("tax_returns"."to_pay" >= 0),
	CONSTRAINT "tax_returns_naira" CHECK ("tax_returns"."currency" = 'NGN'),
	CONSTRAINT "tax_returns_unfiled" CHECK (("tax_returns"."unfiled_at" is null) = ("tax_returns"."unfiled_by_name" is null)
        and ("tax_returns"."unfiled_at" is null) = ("tax_returns"."unfile_reason" is null))
);
--> statement-breakpoint
ALTER TABLE "bank_line_links" DROP CONSTRAINT "bank_line_links_kind";--> statement-breakpoint
ALTER TABLE "bank_line_links" ADD COLUMN "tax_remittance_id" uuid;--> statement-breakpoint
ALTER TABLE "wht_rule_templates" ADD COLUMN "authority" "wht_authority" DEFAULT 'nrs' NOT NULL;--> statement-breakpoint
ALTER TABLE "wht_rules" ADD COLUMN "authority" "wht_authority" DEFAULT 'nrs' NOT NULL;--> statement-breakpoint
ALTER TABLE "tax_due_rules" ADD CONSTRAINT "tax_due_rules_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_remittances" ADD CONSTRAINT "tax_remittances_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_remittances" ADD CONSTRAINT "tax_remittances_return_fk" FOREIGN KEY ("entity_id","return_id") REFERENCES "public"."tax_returns"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_remittances" ADD CONSTRAINT "tax_remittances_bank_fk" FOREIGN KEY ("entity_id","bank_account_id") REFERENCES "public"."bank_accounts"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_remittances" ADD CONSTRAINT "tax_remittances_journal_fk" FOREIGN KEY ("entity_id","journal_id") REFERENCES "public"."ledger_journals"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_remittances" ADD CONSTRAINT "tax_remittances_reversal_journal_fk" FOREIGN KEY ("entity_id","reversal_journal_id") REFERENCES "public"."ledger_journals"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_returns" ADD CONSTRAINT "tax_returns_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_returns" ADD CONSTRAINT "tax_returns_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_returns" ADD CONSTRAINT "tax_returns_account_fk" FOREIGN KEY ("entity_id","account_id") REFERENCES "public"."ledger_accounts"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tax_due_rule_templates_unique" ON "tax_due_rule_templates" USING btree ("kind",coalesce("state_code", ''),"effective_from");--> statement-breakpoint
CREATE INDEX "tax_due_rules_organization_id_kind_index" ON "tax_due_rules" USING btree ("organization_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "tax_due_rules_unique" ON "tax_due_rules" USING btree ("organization_id","kind",coalesce("state_code", ''),"effective_from");--> statement-breakpoint
CREATE INDEX "tax_remittances_organization_id_entity_id_index" ON "tax_remittances" USING btree ("organization_id","entity_id");--> statement-breakpoint
CREATE INDEX "tax_remittances_return_id_index" ON "tax_remittances" USING btree ("return_id");--> statement-breakpoint
CREATE INDEX "tax_remittances_bank_account_id_index" ON "tax_remittances" USING btree ("bank_account_id");--> statement-breakpoint
CREATE INDEX "tax_remittances_journal_id_index" ON "tax_remittances" USING btree ("journal_id");--> statement-breakpoint
CREATE INDEX "tax_remittances_reversal_journal_id_index" ON "tax_remittances" USING btree ("reversal_journal_id");--> statement-breakpoint
CREATE INDEX "tax_returns_organization_id_entity_id_month_index" ON "tax_returns" USING btree ("organization_id","entity_id","month");--> statement-breakpoint
CREATE INDEX "tax_returns_account_id_index" ON "tax_returns" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tax_returns_active_unique" ON "tax_returns" USING btree ("entity_id","kind","scope","month") WHERE "tax_returns"."unfiled_at" is null;--> statement-breakpoint
ALTER TABLE "bank_line_links" ADD CONSTRAINT "bank_line_links_tax_remittance_fk" FOREIGN KEY ("tax_remittance_id") REFERENCES "public"."tax_remittances"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_line_links_tax_remittance_id_index" ON "bank_line_links" USING btree ("tax_remittance_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_line_links_active_tax_remittance" ON "bank_line_links" USING btree ("tax_remittance_id") WHERE "bank_line_links"."released_at" is null and "bank_line_links"."tax_remittance_id" is not null;--> statement-breakpoint
ALTER TABLE "bank_line_links" ADD CONSTRAINT "bank_line_links_kind" CHECK (case "bank_line_links"."kind"::text
        when 'bill_payment' then "bank_line_links"."bill_payment_id" is not null and "bank_line_links"."petty_cash_entry_id" is null and "bank_line_links"."tax_remittance_id" is null and "bank_line_links"."journal_id" is null and "bank_line_links"."how" is not null
        when 'top_up' then "bank_line_links"."petty_cash_entry_id" is not null and "bank_line_links"."bill_payment_id" is null and "bank_line_links"."tax_remittance_id" is null and "bank_line_links"."journal_id" is null and "bank_line_links"."how" is not null
        when 'tax_remittance' then "bank_line_links"."tax_remittance_id" is not null and "bank_line_links"."bill_payment_id" is null and "bank_line_links"."petty_cash_entry_id" is null and "bank_line_links"."journal_id" is null and "bank_line_links"."how" is not null
        else "bank_line_links"."journal_id" is not null and "bank_line_links"."account_id" is not null and "bank_line_links"."property_id" is not null
          and "bank_line_links"."bill_payment_id" is null and "bank_line_links"."petty_cash_entry_id" is null and "bank_line_links"."tax_remittance_id" is null and "bank_line_links"."how" is null end);--> statement-breakpoint
-- A return takes its unfiling once and a remittance its reversal once (vento_set_once() from
-- migration 0026); due-day rule templates never change; a group's rule takes its verification once.
CREATE TRIGGER tax_returns_guard BEFORE UPDATE OR DELETE ON "tax_returns"
  FOR EACH ROW EXECUTE FUNCTION vento_set_once('unfiled_at', 'unfiled_by_member_id',
    'unfiled_by_name', 'unfile_reason');--> statement-breakpoint
CREATE TRIGGER tax_remittances_guard BEFORE UPDATE OR DELETE ON "tax_remittances"
  FOR EACH ROW EXECUTE FUNCTION vento_set_once('reversed_at', 'reversed_by_member_id',
    'reversed_by_name', 'reverse_reason', 'reversal_journal_id');--> statement-breakpoint
CREATE TRIGGER tax_due_rules_guard BEFORE UPDATE OR DELETE ON "tax_due_rules"
  FOR EACH ROW EXECUTE FUNCTION vento_set_once('verified_on', 'verified_by_member_id',
    'verified_by_name', 'verified_source');--> statement-breakpoint
CREATE TRIGGER tax_due_rule_templates_append_only BEFORE UPDATE OR DELETE ON "tax_due_rule_templates"
  FOR EACH ROW EXECUTE FUNCTION vento_forbid_update_delete();--> statement-breakpoint
-- WHT rules gain who their deductions are paid to (plan row 8, spec "WHT deducted"): NRS for payees
-- that are companies, the state IRS (of the paying hotel's state) for individuals. Data To verify:
-- per the Deduction of Tax at Source (Withholding) Regulations 2024, reg. 7, deductions from
-- companies go to the federal authority and from individuals to the state where they reside; the
-- paying hotel's state stands in for the payee's until finance confirms (spec open question 2).
UPDATE "wht_rule_templates" SET "authority" = 'state_irs' WHERE "payee_type" = 'individual';--> statement-breakpoint
UPDATE "wht_rules" SET "authority" = 'state_irs' WHERE "payee_type" = 'individual';--> statement-breakpoint
-- Vento's due days (spec "Due dates"), default seed values To verify: finance or legal confirms each
-- and records the source before go-live. Checked 15 Dec 2026 against secondary sources only:
--   VAT: on or before the 21st of the following month (Nigeria Tax Administration Act 2025, as
--     summarised by KPMG and Banwo & Ighodalo).
--   WHT to NRS: by the 21st of the month after the payment; WHT to a state IRS: by the 30th
--     (Deduction of Tax at Source (Withholding) Regulations 2024, reg. 7, as summarised by PwC/EY).
--   Lagos consumption tax: by the 20th of the month after collection (Hotel Occupancy and
--     Restaurant Consumption Law 2009, as quoted by LIRS officials and Templars, 2023).
INSERT INTO "tax_due_rule_templates" ("kind", "state_code", "day", "effective_from", "source")
VALUES
  ('vat', NULL, 21, '2026-01-01', 'Nigeria Tax Administration Act 2025: VAT return and payment by the 21st of the following month (secondary sources). To verify.'),
  ('wht', NULL, 21, '2024-07-01', 'Deduction of Tax at Source (Withholding) Regulations 2024, reg. 7: WHT to NRS by the 21st of the month after payment (secondary sources). To verify.'),
  ('wht', 'LA', 30, '2024-07-01', 'Deduction of Tax at Source (Withholding) Regulations 2024, reg. 7: WHT to a state IRS by the 30th of the month after payment (secondary sources). To verify.'),
  ('consumption_tax', 'LA', 20, '2009-01-01', 'Lagos Hotel Occupancy and Restaurant Consumption Law 2009: remit by the 20th of the month after collection (as quoted by LIRS, 2023). To verify.');
