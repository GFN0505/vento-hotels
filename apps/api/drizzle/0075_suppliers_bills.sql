CREATE TYPE "public"."bill_status" AS ENUM('draft', 'pending_approval', 'approved', 'part_paid', 'paid', 'void');--> statement-breakpoint
CREATE TYPE "public"."payee_type" AS ENUM('company', 'individual');--> statement-breakpoint
CREATE TYPE "public"."bill_payment_source" AS ENUM('bank', 'petty_cash');--> statement-breakpoint
CREATE TYPE "public"."petty_cash_entry_kind" AS ENUM('top_up', 'expense', 'bill_payment', 'bill_payment_reversed', 'count');--> statement-breakpoint
CREATE TYPE "public"."wht_category" AS ENUM('supply_of_goods', 'construction', 'contracts', 'professional_services', 'commission', 'rent', 'other_services', 'none');--> statement-breakpoint
ALTER TYPE "public"."approval_kind" ADD VALUE 'bill';--> statement-breakpoint
ALTER TYPE "public"."journal_source" ADD VALUE 'bill';--> statement-breakpoint
ALTER TYPE "public"."journal_source" ADD VALUE 'bill_payment';--> statement-breakpoint
ALTER TYPE "public"."journal_source" ADD VALUE 'petty_cash';--> statement-breakpoint
ALTER TYPE "public"."ledger_mapping_kind" ADD VALUE 'accounts_payable';--> statement-breakpoint
ALTER TYPE "public"."ledger_mapping_kind" ADD VALUE 'input_vat';--> statement-breakpoint
ALTER TYPE "public"."ledger_mapping_kind" ADD VALUE 'wht_payable';--> statement-breakpoint
ALTER TYPE "public"."ledger_mapping_kind" ADD VALUE 'cash_over_short';--> statement-breakpoint
ALTER TYPE "public"."ledger_mapping_kind" ADD VALUE 'opening_equity';--> statement-breakpoint
ALTER TYPE "public"."import_kind" ADD VALUE 'suppliers';--> statement-breakpoint
CREATE TABLE "bill_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"bill_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"account_id" uuid NOT NULL,
	"department" "ledger_department",
	"description" text NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bill_lines_line_unique" UNIQUE("bill_id","line_no"),
	CONSTRAINT "bill_lines_amount" CHECK ("bill_lines"."amount" > 0),
	CONSTRAINT "bill_lines_currency" CHECK ("bill_lines"."currency" = 'NGN')
);
--> statement-breakpoint
CREATE TABLE "bill_payments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"bill_id" uuid NOT NULL,
	"paid_on" date NOT NULL,
	"source" "bill_payment_source" NOT NULL,
	"bank_account_id" uuid,
	"petty_cash_id" uuid,
	"reference" text NOT NULL,
	"gross" numeric(14, 2) NOT NULL,
	"wht" numeric(14, 2) DEFAULT '0' NOT NULL,
	"net" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"wht_rule_id" uuid,
	"wht_rate" numeric(7, 4),
	"wht_category" "wht_category",
	"wht_to_verify" boolean DEFAULT false NOT NULL,
	"wht_override_reason" text,
	"journal_id" uuid NOT NULL,
	"reverses_id" uuid,
	"reason" text,
	"by_member_id" uuid,
	"by_name" text NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bill_payments_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "bill_payments_currency" CHECK ("bill_payments"."currency" = 'NGN'),
	CONSTRAINT "bill_payments_amounts" CHECK ("bill_payments"."gross" > 0 and "bill_payments"."wht" >= 0 and "bill_payments"."wht" <= "bill_payments"."gross" and "bill_payments"."net" = "bill_payments"."gross" - "bill_payments"."wht"),
	CONSTRAINT "bill_payments_source" CHECK (("bill_payments"."source" = 'bank') = ("bill_payments"."bank_account_id" is not null)
        and ("bill_payments"."source" = 'petty_cash') = ("bill_payments"."petty_cash_id" is not null)),
	CONSTRAINT "bill_payments_reversal" CHECK (("bill_payments"."reverses_id" is null) = ("bill_payments"."reason" is null))
);
--> statement-breakpoint
CREATE TABLE "bills" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"supplier_invoice_number" text NOT NULL,
	"bill_date" date NOT NULL,
	"due_date" date NOT NULL,
	"status" "bill_status" DEFAULT 'draft' NOT NULL,
	"subtotal" numeric(14, 2) NOT NULL,
	"input_vat" numeric(14, 2) DEFAULT '0' NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"entered_by_member_id" uuid,
	"entered_by_name" text NOT NULL,
	"approval_id" uuid,
	"approved_by_member_id" uuid,
	"approved_by_name" text,
	"approved_at" timestamp with time zone,
	"journal_id" uuid,
	"declined_by_name" text,
	"decline_comment" text,
	"voided_at" timestamp with time zone,
	"voided_by_name" text,
	"void_reason" text,
	"void_journal_id" uuid,
	"opening" boolean DEFAULT false NOT NULL,
	"import_job_id" uuid,
	"idempotency_key" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bills_entity_id_id_unique" UNIQUE("entity_id","id"),
	CONSTRAINT "bills_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "bills_currency" CHECK ("bills"."currency" = 'NGN'),
	CONSTRAINT "bills_due" CHECK ("bills"."due_date" >= "bills"."bill_date"),
	CONSTRAINT "bills_amounts" CHECK ("bills"."subtotal" > 0 and "bills"."input_vat" >= 0 and "bills"."total" = "bills"."subtotal" + "bills"."input_vat"),
	CONSTRAINT "bills_invoice_number" CHECK (char_length("bills"."supplier_invoice_number") between 1 and 40),
	CONSTRAINT "bills_posted" CHECK ("bills"."status" not in ('approved', 'part_paid', 'paid') or "bills"."journal_id" is not null),
	CONSTRAINT "bills_void" CHECK (("bills"."status" = 'void') = ("bills"."voided_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "petty_cash_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"petty_cash_id" uuid NOT NULL,
	"kind" "petty_cash_entry_kind" NOT NULL,
	"date" date NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"account_id" uuid,
	"department" "ledger_department",
	"input_vat" numeric(14, 2),
	"description" text,
	"supplier_id" uuid,
	"receipt_key" text,
	"receipt_content_type" text,
	"bank_account_id" uuid,
	"reference" text,
	"expected" numeric(14, 2),
	"counted" numeric(14, 2),
	"bill_payment_id" uuid,
	"journal_id" uuid,
	"by_member_id" uuid,
	"by_name" text NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "petty_cash_entries_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "petty_cash_entries_currency" CHECK ("petty_cash_entries"."currency" = 'NGN'),
	CONSTRAINT "petty_cash_entries_sign" CHECK (case "petty_cash_entries"."kind"
        when 'top_up' then "petty_cash_entries"."amount" > 0
        when 'bill_payment_reversed' then "petty_cash_entries"."amount" > 0
        when 'expense' then "petty_cash_entries"."amount" < 0
        when 'bill_payment' then "petty_cash_entries"."amount" < 0
        else true end),
	CONSTRAINT "petty_cash_entries_journal" CHECK (("petty_cash_entries"."journal_id" is null) = ("petty_cash_entries"."kind" = 'count' and "petty_cash_entries"."amount" = 0)),
	CONSTRAINT "petty_cash_entries_count" CHECK (("petty_cash_entries"."kind" = 'count') = ("petty_cash_entries"."counted" is not null and "petty_cash_entries"."expected" is not null)),
	CONSTRAINT "petty_cash_entries_expense" CHECK (("petty_cash_entries"."kind" = 'expense') = ("petty_cash_entries"."account_id" is not null)),
	CONSTRAINT "petty_cash_entries_payment" CHECK (("petty_cash_entries"."kind" in ('bill_payment', 'bill_payment_reversed')) = ("petty_cash_entries"."bill_payment_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "petty_cash_floats" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"float_amount" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"set_up_by_name" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "petty_cash_floats_property_unique" UNIQUE("property_id"),
	CONSTRAINT "petty_cash_floats_entity_id_id_unique" UNIQUE("entity_id","id"),
	CONSTRAINT "petty_cash_floats_amount" CHECK ("petty_cash_floats"."float_amount" > 0),
	CONSTRAINT "petty_cash_floats_currency" CHECK ("petty_cash_floats"."currency" = 'NGN')
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"tin" text,
	"rc_number" text,
	"contact_name" text,
	"phone" text,
	"email" text,
	"address" text,
	"bank_name" text,
	"account_number" text,
	"account_name" text,
	"wht_category" "wht_category" NOT NULL,
	"payee_type" "payee_type" DEFAULT 'company' NOT NULL,
	"archived_at" timestamp with time zone,
	"archive_reason" text,
	"import_job_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppliers_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "suppliers_name" CHECK (char_length("suppliers"."name") between 2 and 120),
	CONSTRAINT "suppliers_account_number" CHECK ("suppliers"."account_number" is null or "suppliers"."account_number" ~ '^[0-9]{10}$'),
	CONSTRAINT "suppliers_bank_complete" CHECK (("suppliers"."bank_name" is null) = ("suppliers"."account_number" is null)
        and ("suppliers"."account_number" is null) = ("suppliers"."account_name" is null))
);
--> statement-breakpoint
CREATE TABLE "wht_rule_templates" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"category" "wht_category" NOT NULL,
	"payee_type" "payee_type" NOT NULL,
	"rate_percent" numeric(7, 4) NOT NULL,
	"rate_without_tin" numeric(7, 4) NOT NULL,
	"effective_from" date NOT NULL,
	"effective_to" date,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wht_rule_templates_unique" UNIQUE("category","payee_type","effective_from"),
	CONSTRAINT "wht_rule_templates_rates" CHECK ("wht_rule_templates"."rate_percent" between 0 and 100
      and "wht_rule_templates"."rate_without_tin" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "wht_rules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"category" "wht_category" NOT NULL,
	"payee_type" "payee_type" NOT NULL,
	"rate_percent" numeric(7, 4) NOT NULL,
	"rate_without_tin" numeric(7, 4) NOT NULL,
	"effective_from" date NOT NULL,
	"effective_to" date,
	"source" text NOT NULL,
	"verified_on" date,
	"verified_by_name" text,
	"verified_source" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wht_rules_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "wht_rules_unique" UNIQUE("organization_id","category","payee_type","effective_from"),
	CONSTRAINT "wht_rules_rates" CHECK ("wht_rules"."rate_percent" between 0 and 100
      and "wht_rules"."rate_without_tin" between 0 and 100),
	CONSTRAINT "wht_rules_range" CHECK ("wht_rules"."effective_to" is null or "wht_rules"."effective_to" > "wht_rules"."effective_from"),
	CONSTRAINT "wht_rules_verified" CHECK (("wht_rules"."verified_on" is null) = ("wht_rules"."verified_by_name" is null)
        and ("wht_rules"."verified_on" is null) = ("wht_rules"."verified_source" is null))
);
--> statement-breakpoint
ALTER TABLE "bill_lines" ADD CONSTRAINT "bill_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_lines" ADD CONSTRAINT "bill_lines_bill_fk" FOREIGN KEY ("entity_id","bill_id") REFERENCES "public"."bills"("entity_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_lines" ADD CONSTRAINT "bill_lines_account_fk" FOREIGN KEY ("entity_id","account_id") REFERENCES "public"."ledger_accounts"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_reverses_id_bill_payments_id_fk" FOREIGN KEY ("reverses_id") REFERENCES "public"."bill_payments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_bill_fk" FOREIGN KEY ("entity_id","bill_id") REFERENCES "public"."bills"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_bank_fk" FOREIGN KEY ("entity_id","bank_account_id") REFERENCES "public"."bank_accounts"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_petty_cash_fk" FOREIGN KEY ("entity_id","petty_cash_id") REFERENCES "public"."petty_cash_floats"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_wht_rule_fk" FOREIGN KEY ("organization_id","wht_rule_id") REFERENCES "public"."wht_rules"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_journal_fk" FOREIGN KEY ("entity_id","journal_id") REFERENCES "public"."ledger_journals"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_supplier_fk" FOREIGN KEY ("organization_id","supplier_id") REFERENCES "public"."suppliers"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_journal_fk" FOREIGN KEY ("entity_id","journal_id") REFERENCES "public"."ledger_journals"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_void_journal_fk" FOREIGN KEY ("entity_id","void_journal_id") REFERENCES "public"."ledger_journals"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_entries" ADD CONSTRAINT "petty_cash_entries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_entries" ADD CONSTRAINT "petty_cash_entries_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_entries" ADD CONSTRAINT "petty_cash_entries_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_entries" ADD CONSTRAINT "petty_cash_entries_float_fk" FOREIGN KEY ("entity_id","petty_cash_id") REFERENCES "public"."petty_cash_floats"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_entries" ADD CONSTRAINT "petty_cash_entries_account_fk" FOREIGN KEY ("entity_id","account_id") REFERENCES "public"."ledger_accounts"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_entries" ADD CONSTRAINT "petty_cash_entries_supplier_fk" FOREIGN KEY ("organization_id","supplier_id") REFERENCES "public"."suppliers"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_entries" ADD CONSTRAINT "petty_cash_entries_bank_fk" FOREIGN KEY ("entity_id","bank_account_id") REFERENCES "public"."bank_accounts"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_entries" ADD CONSTRAINT "petty_cash_entries_payment_fk" FOREIGN KEY ("bill_payment_id") REFERENCES "public"."bill_payments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_entries" ADD CONSTRAINT "petty_cash_entries_journal_fk" FOREIGN KEY ("entity_id","journal_id") REFERENCES "public"."ledger_journals"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_floats" ADD CONSTRAINT "petty_cash_floats_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_floats" ADD CONSTRAINT "petty_cash_floats_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_floats" ADD CONSTRAINT "petty_cash_floats_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash_floats" ADD CONSTRAINT "petty_cash_floats_account_fk" FOREIGN KEY ("entity_id","account_id") REFERENCES "public"."ledger_accounts"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_rules" ADD CONSTRAINT "wht_rules_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bill_lines_organization_id_entity_id_index" ON "bill_lines" USING btree ("organization_id","entity_id");--> statement-breakpoint
CREATE INDEX "bill_lines_bill_id_index" ON "bill_lines" USING btree ("bill_id");--> statement-breakpoint
CREATE INDEX "bill_lines_account_id_index" ON "bill_lines" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "bill_payments_organization_id_property_id_index" ON "bill_payments" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "bill_payments_bill_id_index" ON "bill_payments" USING btree ("bill_id");--> statement-breakpoint
CREATE INDEX "bill_payments_bank_account_id_index" ON "bill_payments" USING btree ("bank_account_id");--> statement-breakpoint
CREATE INDEX "bill_payments_petty_cash_id_index" ON "bill_payments" USING btree ("petty_cash_id");--> statement-breakpoint
CREATE INDEX "bill_payments_journal_id_index" ON "bill_payments" USING btree ("journal_id");--> statement-breakpoint
CREATE INDEX "bill_payments_wht_rule_id_index" ON "bill_payments" USING btree ("wht_rule_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bill_payments_reversed_once" ON "bill_payments" USING btree ("reverses_id") WHERE "bill_payments"."reverses_id" is not null;--> statement-breakpoint
CREATE INDEX "bills_organization_id_property_id_status_index" ON "bills" USING btree ("organization_id","property_id","status");--> statement-breakpoint
CREATE INDEX "bills_organization_id_entity_id_index" ON "bills" USING btree ("organization_id","entity_id");--> statement-breakpoint
CREATE INDEX "bills_supplier_id_index" ON "bills" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "bills_approval_id_index" ON "bills" USING btree ("approval_id");--> statement-breakpoint
CREATE INDEX "bills_journal_id_index" ON "bills" USING btree ("journal_id");--> statement-breakpoint
CREATE INDEX "bills_void_journal_id_index" ON "bills" USING btree ("void_journal_id");--> statement-breakpoint
CREATE INDEX "bills_import_job_id_index" ON "bills" USING btree ("import_job_id");--> statement-breakpoint
CREATE INDEX "bills_organization_id_property_id_due_date_index" ON "bills" USING btree ("organization_id","property_id","due_date");--> statement-breakpoint
CREATE UNIQUE INDEX "bills_invoice_number_unique" ON "bills" USING btree ("supplier_id",lower("supplier_invoice_number")) WHERE "bills"."status" <> 'void';--> statement-breakpoint
CREATE INDEX "petty_cash_entries_organization_id_property_id_date_index" ON "petty_cash_entries" USING btree ("organization_id","property_id","date");--> statement-breakpoint
CREATE INDEX "petty_cash_entries_petty_cash_id_index" ON "petty_cash_entries" USING btree ("petty_cash_id");--> statement-breakpoint
CREATE INDEX "petty_cash_entries_account_id_index" ON "petty_cash_entries" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "petty_cash_entries_supplier_id_index" ON "petty_cash_entries" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "petty_cash_entries_bank_account_id_index" ON "petty_cash_entries" USING btree ("bank_account_id");--> statement-breakpoint
CREATE INDEX "petty_cash_entries_bill_payment_id_index" ON "petty_cash_entries" USING btree ("bill_payment_id");--> statement-breakpoint
CREATE INDEX "petty_cash_entries_journal_id_index" ON "petty_cash_entries" USING btree ("journal_id");--> statement-breakpoint
CREATE INDEX "petty_cash_floats_organization_id_entity_id_index" ON "petty_cash_floats" USING btree ("organization_id","entity_id");--> statement-breakpoint
CREATE INDEX "petty_cash_floats_account_id_index" ON "petty_cash_floats" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "suppliers_organization_id_index" ON "suppliers" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "suppliers_import_job_id_index" ON "suppliers" USING btree ("import_job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "suppliers_active_name_unique" ON "suppliers" USING btree ("organization_id",lower("name")) WHERE "suppliers"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "wht_rules_organization_id_category_payee_type_index" ON "wht_rules" USING btree ("organization_id","category","payee_type");--> statement-breakpoint
-- Append-only (decision 0004): a bill payment and a petty cash movement are never changed or
-- deleted; a correction is a reversing row (a payment's reversal points at it) with its own journal.
CREATE TRIGGER bill_payments_append_only BEFORE UPDATE OR DELETE ON "bill_payments"
  FOR EACH ROW EXECUTE FUNCTION vento_forbid_update_delete();--> statement-breakpoint
CREATE TRIGGER petty_cash_entries_append_only BEFORE UPDATE OR DELETE ON "petty_cash_entries"
  FOR EACH ROW EXECUTE FUNCTION vento_forbid_update_delete();--> statement-breakpoint
-- A bill is edited only as a draft: from approval on, what it owes, to whom and when can't change
-- (the approval's binding and the journal both stand on them), a void never comes back, and only a
-- draft is deleted (Discard).
CREATE FUNCTION bills_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'DELETE on a % bill is not allowed: void it instead.', OLD.status
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'void' THEN
    RAISE EXCEPTION 'UPDATE on a void bill is not allowed.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status NOT IN ('draft', 'pending_approval') AND (
    (NEW.supplier_id, NEW.entity_id, NEW.property_id, NEW.supplier_invoice_number, NEW.bill_date,
      NEW.due_date, NEW.subtotal, NEW.input_vat, NEW.total, NEW.journal_id, NEW.opening)
    IS DISTINCT FROM
    (OLD.supplier_id, OLD.entity_id, OLD.property_id, OLD.supplier_invoice_number, OLD.bill_date,
      OLD.due_date, OLD.subtotal, OLD.input_vat, OLD.total, OLD.journal_id, OLD.opening)
    OR NEW.status IN ('draft', 'pending_approval')
  ) THEN
    RAISE EXCEPTION 'An approved bill does not change: void it and enter it again.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bills_guard BEFORE UPDATE OR DELETE ON "bills"
  FOR EACH ROW EXECUTE FUNCTION bills_guard();
--> statement-breakpoint
-- A bill's lines change only while it is a draft (a discarded draft's cascade finds no bill).
CREATE FUNCTION bill_lines_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  current_status bill_status;
BEGIN
  SELECT status INTO current_status FROM bills
    WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.bill_id ELSE NEW.bill_id END;
  IF current_status IS NOT NULL AND current_status <> 'draft' THEN
    RAISE EXCEPTION '% on the lines of a % bill is not allowed.', TG_OP, current_status
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bill_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON "bill_lines"
  FOR EACH ROW EXECUTE FUNCTION bill_lines_guard();
--> statement-breakpoint
-- Vento's starting WHT rules (plan ⚑ 5), copied into each group's wht_rules on first use. Every
-- value is a default seed value To verify: finance or legal confirms it and records the source
-- before go-live. Rates per the Deduction of Tax at Source (Withholding) Regulations 2024, First
-- Schedule, for resident payees (in force 1 Jul 2024), as summarised by PwC Tax Summaries (reviewed
-- 29 May 2026). Without a TIN: twice the rate, at most 20%, for non-passive income; rent kept at its
-- own rate (passive income). Whether the Nigeria Tax Act 2025 (from 1 Jan 2026) changed any of this
-- is not confirmed.
INSERT INTO "wht_rule_templates" ("category", "payee_type", "rate_percent", "rate_without_tin", "effective_from", "source")
SELECT c.category::wht_category, p.payee_type::payee_type, c.rate, c.without_tin, '2024-07-01'::date, c.source
FROM (VALUES
  ('supply_of_goods', 2, 4, 'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule: supply of goods other than by the manufacturer. To verify.'),
  ('construction', 2, 4, 'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule: building and construction (roads, bridges, buildings, power plants). To verify.'),
  ('contracts', 5, 10, 'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule: other construction and related activities. To verify.'),
  ('professional_services', 5, 10, 'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule: consultancy, professional, management and technical fees. To verify.'),
  ('commission', 5, 10, 'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule: commission. To verify.'),
  ('rent', 10, 10, 'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule: rent, hire or lease; the no-TIN doubling read as not applying to passive income. To verify.'),
  ('other_services', 2, 4, 'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule: other services not listed. To verify.'),
  ('none', 0, 0, 'No WHT: a payment the regulations exempt or don''t cover (e.g. goods bought from the manufacturer), as finance decides.')
) AS c(category, rate, without_tin, source)
CROSS JOIN (VALUES ('company'), ('individual')) AS p(payee_type);
