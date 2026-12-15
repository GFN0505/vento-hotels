CREATE TYPE "public"."payroll_adjustment_kind" AS ENUM('addition', 'deduction');--> statement-breakpoint
CREATE TYPE "public"."payroll_run_status" AS ENUM('draft', 'reviewed', 'approved', 'paid', 'discarded');--> statement-breakpoint
CREATE TYPE "public"."payslip_email_status" AS ENUM('queued', 'sent', 'failed');--> statement-breakpoint
ALTER TYPE "public"."approval_kind" ADD VALUE 'payroll_run';--> statement-breakpoint
ALTER TYPE "public"."bank_link_kind" ADD VALUE 'payroll_payment';--> statement-breakpoint
ALTER TYPE "public"."journal_source" ADD VALUE 'payroll';--> statement-breakpoint
ALTER TYPE "public"."journal_source" ADD VALUE 'payroll_payment';--> statement-breakpoint
ALTER TYPE "public"."ledger_mapping_kind" ADD VALUE 'payroll_cost';--> statement-breakpoint
ALTER TYPE "public"."ledger_mapping_kind" ADD VALUE 'payroll_payable';--> statement-breakpoint
ALTER TYPE "public"."tax_return_kind" ADD VALUE 'paye';--> statement-breakpoint
ALTER TYPE "public"."tax_return_kind" ADD VALUE 'pension';--> statement-breakpoint
ALTER TYPE "public"."tax_return_kind" ADD VALUE 'nhf';--> statement-breakpoint
ALTER TYPE "public"."tax_return_kind" ADD VALUE 'nsitf';--> statement-breakpoint
ALTER TYPE "public"."tax_return_kind" ADD VALUE 'itf';--> statement-breakpoint
CREATE TABLE "payroll_run_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" "payroll_adjustment_kind" NOT NULL,
	"label" text NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"taxable" boolean NOT NULL,
	"reason" text NOT NULL,
	"added_by_member_id" uuid NOT NULL,
	"added_by_name" text NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_run_adjustments_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "payroll_run_adjustments_amount" CHECK ("payroll_run_adjustments"."amount" > 0),
	CONSTRAINT "payroll_run_adjustments_label" CHECK (char_length("payroll_run_adjustments"."label") between 2 and 60),
	CONSTRAINT "payroll_run_adjustments_taxable" CHECK ("payroll_run_adjustments"."kind" = 'addition' or not "payroll_run_adjustments"."taxable")
);
--> statement-breakpoint
CREATE TABLE "payroll_run_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"staff_number" text NOT NULL,
	"job_title" text NOT NULL,
	"department" "ledger_department" NOT NULL,
	"hotel_ids" jsonb NOT NULL,
	"state_of_residence" text,
	"pfa" text,
	"bank_name" text,
	"account_last4" text,
	"days" integer NOT NULL,
	"days_in_month" integer NOT NULL,
	"gross" numeric(14, 2) DEFAULT '0' NOT NULL,
	"additions" numeric(14, 2) DEFAULT '0' NOT NULL,
	"taxable" numeric(14, 2) DEFAULT '0' NOT NULL,
	"pensionable" numeric(14, 2) DEFAULT '0' NOT NULL,
	"basic" numeric(14, 2) DEFAULT '0' NOT NULL,
	"paye" numeric(14, 2) DEFAULT '0' NOT NULL,
	"pension" numeric(14, 2) DEFAULT '0' NOT NULL,
	"nhf" numeric(14, 2) DEFAULT '0' NOT NULL,
	"other_deductions" numeric(14, 2) DEFAULT '0' NOT NULL,
	"net" numeric(14, 2) DEFAULT '0' NOT NULL,
	"pension_employer" numeric(14, 2) DEFAULT '0' NOT NULL,
	"nsitf" numeric(14, 2) DEFAULT '0' NOT NULL,
	"itf" numeric(14, 2) DEFAULT '0' NOT NULL,
	"earnings" jsonb NOT NULL,
	"deductions" jsonb NOT NULL,
	"ytd_gross" numeric(14, 2) DEFAULT '0' NOT NULL,
	"ytd_paye" numeric(14, 2) DEFAULT '0' NOT NULL,
	"ytd_pension" numeric(14, 2) DEFAULT '0' NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_run_lines_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "payroll_run_lines_net" CHECK ("payroll_run_lines"."net" >= 0),
	CONSTRAINT "payroll_run_lines_days" CHECK ("payroll_run_lines"."days" between 1 and "payroll_run_lines"."days_in_month")
);
--> statement-breakpoint
CREATE TABLE "payroll_runs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"month" text NOT NULL,
	"period_end" date NOT NULL,
	"status" "payroll_run_status" DEFAULT 'draft' NOT NULL,
	"headcount" integer DEFAULT 0 NOT NULL,
	"gross" numeric(14, 2) DEFAULT '0' NOT NULL,
	"additions" numeric(14, 2) DEFAULT '0' NOT NULL,
	"paye" numeric(14, 2) DEFAULT '0' NOT NULL,
	"pension" numeric(14, 2) DEFAULT '0' NOT NULL,
	"nhf" numeric(14, 2) DEFAULT '0' NOT NULL,
	"other_deductions" numeric(14, 2) DEFAULT '0' NOT NULL,
	"net" numeric(14, 2) DEFAULT '0' NOT NULL,
	"pension_employer" numeric(14, 2) DEFAULT '0' NOT NULL,
	"nsitf" numeric(14, 2) DEFAULT '0' NOT NULL,
	"itf" numeric(14, 2) DEFAULT '0' NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"prepared_by_member_id" uuid NOT NULL,
	"prepared_by_name" text NOT NULL,
	"changed_by_member_id" uuid NOT NULL,
	"changed_by_name" text NOT NULL,
	"approval_id" uuid,
	"approver_member_id" uuid,
	"approver_name" text,
	"approved_at" timestamp with time zone,
	"self_approved" boolean DEFAULT false NOT NULL,
	"sent_back_by_name" text,
	"sent_back_reason" text,
	"journal_id" uuid,
	"paid_on" date,
	"paid_bank_account_id" uuid,
	"paid_amount" numeric(14, 2),
	"paid_by_member_id" uuid,
	"paid_by_name" text,
	"paid_at" timestamp with time zone,
	"paid_journal_id" uuid,
	"pay_idempotency_key" uuid,
	"discarded_at" timestamp with time zone,
	"discarded_by_name" text,
	"discard_reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_runs_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "payroll_runs_entity_id_id_unique" UNIQUE("entity_id","id"),
	CONSTRAINT "payroll_runs_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "payroll_runs_pay_idempotency_unique" UNIQUE("organization_id","pay_idempotency_key"),
	CONSTRAINT "payroll_runs_month" CHECK ("payroll_runs"."month" ~ '^[0-9]{4}-[0-9]{2}$'),
	CONSTRAINT "payroll_runs_period_end" CHECK (to_char("payroll_runs"."period_end", 'YYYY-MM') = "payroll_runs"."month"
        and "payroll_runs"."period_end" = (date_trunc('month', "payroll_runs"."period_end") + interval '1 month - 1 day')::date),
	CONSTRAINT "payroll_runs_naira" CHECK ("payroll_runs"."currency" = 'NGN'),
	CONSTRAINT "payroll_runs_net" CHECK ("payroll_runs"."net" >= 0),
	CONSTRAINT "payroll_runs_approved" CHECK (("payroll_runs"."status" in ('approved', 'paid')) = ("payroll_runs"."approved_at" is not null and "payroll_runs"."approver_name" is not null)),
	CONSTRAINT "payroll_runs_paid" CHECK (("payroll_runs"."status" = 'paid') = ("payroll_runs"."paid_on" is not null and "payroll_runs"."paid_at" is not null
        and "payroll_runs"."paid_by_name" is not null and "payroll_runs"."paid_amount" is not null)),
	CONSTRAINT "payroll_runs_discarded" CHECK (("payroll_runs"."status" = 'discarded') = ("payroll_runs"."discarded_at" is not null and "payroll_runs"."discard_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "payslip_emails" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"line_id" uuid NOT NULL,
	"recipient" text NOT NULL,
	"status" "payslip_email_status" DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"provider_message_id" text,
	"sent_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bank_line_links" DROP CONSTRAINT "bank_line_links_kind";--> statement-breakpoint
ALTER TABLE "tax_returns" DROP CONSTRAINT "tax_returns_scope";--> statement-breakpoint
ALTER TABLE "bank_line_links" ADD COLUMN "payroll_run_id" uuid;--> statement-breakpoint
ALTER TABLE "tax_returns" ADD COLUMN "payroll_run_id" uuid;--> statement-breakpoint
ALTER TABLE "payroll_run_adjustments" ADD CONSTRAINT "payroll_run_adjustments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_run_adjustments" ADD CONSTRAINT "payroll_run_adjustments_run_fk" FOREIGN KEY ("organization_id","run_id") REFERENCES "public"."payroll_runs"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_run_adjustments" ADD CONSTRAINT "payroll_run_adjustments_employee_fk" FOREIGN KEY ("organization_id","employee_id") REFERENCES "public"."employees"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_run_lines" ADD CONSTRAINT "payroll_run_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_run_lines" ADD CONSTRAINT "payroll_run_lines_run_fk" FOREIGN KEY ("organization_id","run_id") REFERENCES "public"."payroll_runs"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_run_lines" ADD CONSTRAINT "payroll_run_lines_employee_fk" FOREIGN KEY ("organization_id","employee_id") REFERENCES "public"."employees"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_bank_fk" FOREIGN KEY ("entity_id","paid_bank_account_id") REFERENCES "public"."bank_accounts"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_journal_fk" FOREIGN KEY ("entity_id","journal_id") REFERENCES "public"."ledger_journals"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_paid_journal_fk" FOREIGN KEY ("entity_id","paid_journal_id") REFERENCES "public"."ledger_journals"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslip_emails" ADD CONSTRAINT "payslip_emails_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslip_emails" ADD CONSTRAINT "payslip_emails_run_fk" FOREIGN KEY ("organization_id","run_id") REFERENCES "public"."payroll_runs"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslip_emails" ADD CONSTRAINT "payslip_emails_line_fk" FOREIGN KEY ("organization_id","line_id") REFERENCES "public"."payroll_run_lines"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payroll_run_adjustments_run_id_index" ON "payroll_run_adjustments" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "payroll_run_adjustments_organization_id_employee_id_index" ON "payroll_run_adjustments" USING btree ("organization_id","employee_id");--> statement-breakpoint
CREATE INDEX "payroll_run_lines_organization_id_employee_id_index" ON "payroll_run_lines" USING btree ("organization_id","employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_run_lines_unique" ON "payroll_run_lines" USING btree ("run_id","employee_id");--> statement-breakpoint
CREATE INDEX "payroll_runs_organization_id_entity_id_month_index" ON "payroll_runs" USING btree ("organization_id","entity_id","month");--> statement-breakpoint
CREATE INDEX "payroll_runs_journal_id_index" ON "payroll_runs" USING btree ("journal_id");--> statement-breakpoint
CREATE INDEX "payroll_runs_paid_journal_id_index" ON "payroll_runs" USING btree ("paid_journal_id");--> statement-breakpoint
CREATE INDEX "payroll_runs_paid_bank_account_id_index" ON "payroll_runs" USING btree ("paid_bank_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_runs_month_unique" ON "payroll_runs" USING btree ("entity_id","month") WHERE "payroll_runs"."status" <> 'discarded';--> statement-breakpoint
CREATE INDEX "payslip_emails_run_id_index" ON "payslip_emails" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "payslip_emails_organization_id_status_index" ON "payslip_emails" USING btree ("organization_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "payslip_emails_line_unique" ON "payslip_emails" USING btree ("line_id");--> statement-breakpoint
ALTER TABLE "bank_line_links" ADD CONSTRAINT "bank_line_links_payroll_run_fk" FOREIGN KEY ("entity_id","payroll_run_id") REFERENCES "public"."payroll_runs"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_returns" ADD CONSTRAINT "tax_returns_payroll_run_fk" FOREIGN KEY ("entity_id","payroll_run_id") REFERENCES "public"."payroll_runs"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_line_links_payroll_run_id_index" ON "bank_line_links" USING btree ("payroll_run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_line_links_active_payroll_run" ON "bank_line_links" USING btree ("payroll_run_id") WHERE "bank_line_links"."released_at" is null and "bank_line_links"."payroll_run_id" is not null;--> statement-breakpoint
CREATE INDEX "tax_returns_payroll_run_id_index" ON "tax_returns" USING btree ("payroll_run_id");--> statement-breakpoint
ALTER TABLE "bank_line_links" ADD CONSTRAINT "bank_line_links_kind" CHECK (case "bank_line_links"."kind"::text
        when 'bill_payment' then "bank_line_links"."bill_payment_id" is not null and "bank_line_links"."petty_cash_entry_id" is null and "bank_line_links"."tax_remittance_id" is null and "bank_line_links"."payroll_run_id" is null and "bank_line_links"."journal_id" is null and "bank_line_links"."how" is not null
        when 'top_up' then "bank_line_links"."petty_cash_entry_id" is not null and "bank_line_links"."bill_payment_id" is null and "bank_line_links"."tax_remittance_id" is null and "bank_line_links"."payroll_run_id" is null and "bank_line_links"."journal_id" is null and "bank_line_links"."how" is not null
        when 'tax_remittance' then "bank_line_links"."tax_remittance_id" is not null and "bank_line_links"."bill_payment_id" is null and "bank_line_links"."petty_cash_entry_id" is null and "bank_line_links"."payroll_run_id" is null and "bank_line_links"."journal_id" is null and "bank_line_links"."how" is not null
        when 'payroll_payment' then "bank_line_links"."payroll_run_id" is not null and "bank_line_links"."bill_payment_id" is null and "bank_line_links"."petty_cash_entry_id" is null and "bank_line_links"."tax_remittance_id" is null and "bank_line_links"."journal_id" is null and "bank_line_links"."how" is not null
        else "bank_line_links"."journal_id" is not null and "bank_line_links"."account_id" is not null and "bank_line_links"."property_id" is not null
          and "bank_line_links"."bill_payment_id" is null and "bank_line_links"."petty_cash_entry_id" is null and "bank_line_links"."tax_remittance_id" is null and "bank_line_links"."payroll_run_id" is null and "bank_line_links"."how" is null end);--> statement-breakpoint
ALTER TABLE "tax_returns" ADD CONSTRAINT "tax_returns_scope" CHECK (case when "tax_returns"."kind"::text in ('vat', 'consumption_tax', 'wht')
        then "tax_returns"."scope" ~ '^(NRS|[A-Z]{2})$' and "tax_returns"."payroll_run_id" is null
        else "tax_returns"."scope" ~ '^[^:]{1,80}$' and "tax_returns"."payroll_run_id" is not null end);--> statement-breakpoint
-- A run's lines and one-off lines change only while it is a draft (Prepare, Recalculate, Add or
-- remove a one-off line); from Send for approval on they are what was reviewed and approved.
CREATE FUNCTION vento_payroll_draft_only() RETURNS trigger AS $$
DECLARE
  run uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.run_id ELSE NEW.run_id END;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM payroll_runs r WHERE r.id = run AND r.status = 'draft') THEN
    RAISE EXCEPTION 'payroll run % is not a draft', run USING ERRCODE = '23001';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.run_id IS DISTINCT FROM OLD.run_id THEN
    RAISE EXCEPTION 'a payroll line stays on its run' USING ERRCODE = '23001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER payroll_run_lines_draft_only BEFORE INSERT OR UPDATE OR DELETE ON payroll_run_lines
  FOR EACH ROW EXECUTE FUNCTION vento_payroll_draft_only();
--> statement-breakpoint
CREATE TRIGGER payroll_run_adjustments_draft_only BEFORE INSERT OR UPDATE OR DELETE ON payroll_run_adjustments
  FOR EACH ROW EXECUTE FUNCTION vento_payroll_draft_only();
--> statement-breakpoint
-- A run is never deleted (a draft is discarded). Once approved its figures, company and month never
-- change, and it only moves on to paid; a paid run never changes.
CREATE FUNCTION vento_payroll_run_locked() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payroll runs are never deleted' USING ERRCODE = '23001';
  END IF;
  IF OLD.status IN ('approved', 'paid') AND (
    (NEW.entity_id, NEW.month, NEW.headcount, NEW.gross, NEW.additions, NEW.paye, NEW.pension,
      NEW.nhf, NEW.other_deductions, NEW.net, NEW.pension_employer, NEW.nsitf, NEW.itf,
      NEW.approved_at, NEW.approver_name, NEW.self_approved, NEW.journal_id)
    IS DISTINCT FROM
    (OLD.entity_id, OLD.month, OLD.headcount, OLD.gross, OLD.additions, OLD.paye, OLD.pension,
      OLD.nhf, OLD.other_deductions, OLD.net, OLD.pension_employer, OLD.nsitf, OLD.itf,
      OLD.approved_at, OLD.approver_name, OLD.self_approved, OLD.journal_id)
    OR NEW.status NOT IN ('approved', 'paid')
    OR (OLD.status = 'paid' AND NEW IS DISTINCT FROM OLD)
  ) THEN
    RAISE EXCEPTION 'payroll run % is locked', OLD.id USING ERRCODE = '23001';
  END IF;
  IF OLD.status = 'discarded' THEN
    RAISE EXCEPTION 'payroll run % was discarded', OLD.id USING ERRCODE = '23001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER payroll_runs_locked BEFORE UPDATE OR DELETE ON payroll_runs
  FOR EACH ROW EXECUTE FUNCTION vento_payroll_run_locked();
