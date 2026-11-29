CREATE TYPE "public"."city_ledger_invoice_kind" AS ENUM('stay', 'opening');--> statement-breakpoint
CREATE TYPE "public"."city_ledger_invoice_status" AS ENUM('issued', 'void');--> statement-breakpoint
CREATE TYPE "public"."city_ledger_receipt_release" AS ENUM('undo', 'reverse');--> statement-breakpoint
CREATE TYPE "public"."corporate_pays_for" AS ENUM('room_nights', 'everything', 'nothing');--> statement-breakpoint
CREATE TYPE "public"."stay_routing" AS ENUM('none', 'room_nights', 'everything');--> statement-breakpoint
ALTER TYPE "public"."approval_kind" ADD VALUE 'credit_limit';--> statement-breakpoint
ALTER TYPE "public"."payment_take_method" ADD VALUE 'city_ledger';--> statement-breakpoint
ALTER TYPE "public"."reservation_guarantee" ADD VALUE 'company';--> statement-breakpoint
CREATE TABLE "city_ledger_invoices" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"property_id" uuid,
	"account_id" uuid NOT NULL,
	"kind" "city_ledger_invoice_kind" NOT NULL,
	"number" integer,
	"number_text" text NOT NULL,
	"legacy_number" text,
	"issue_date" date NOT NULL,
	"due_date" date NOT NULL,
	"terms_days" integer NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"folio_id" uuid,
	"payment_id" uuid,
	"stay_id" uuid,
	"reservation_id" uuid,
	"lpo_number" text,
	"snapshot" jsonb,
	"content_hash" text,
	"status" "city_ledger_invoice_status" DEFAULT 'issued' NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_by_member_id" uuid,
	"voided_by_name" text,
	"void_reason" text,
	"void_business_date" date,
	"einvoice_status" text,
	"einvoice_reference" text,
	"einvoice_qr" text,
	"einvoice_submitted_at" timestamp with time zone,
	"by_member_id" uuid NOT NULL,
	"by_name" text NOT NULL,
	"device_id" uuid,
	"business_date" date NOT NULL,
	"import_job_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "city_ledger_invoices_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "city_ledger_invoices_kind" CHECK (("city_ledger_invoices"."kind" = 'stay') = ("city_ledger_invoices"."number" is not null and "city_ledger_invoices"."folio_id" is not null and "city_ledger_invoices"."property_id" is not null and "city_ledger_invoices"."payment_id" is not null and "city_ledger_invoices"."snapshot" is not null and "city_ledger_invoices"."content_hash" is not null)),
	CONSTRAINT "city_ledger_invoices_amount" CHECK ("city_ledger_invoices"."amount" > 0),
	CONSTRAINT "city_ledger_invoices_currency" CHECK ("city_ledger_invoices"."currency" = 'NGN'),
	CONSTRAINT "city_ledger_invoices_void" CHECK (("city_ledger_invoices"."status" = 'void') = ("city_ledger_invoices"."voided_at" is not null and "city_ledger_invoices"."void_business_date" is not null)),
	CONSTRAINT "city_ledger_invoices_lpo" CHECK ("city_ledger_invoices"."lpo_number" is null or char_length("city_ledger_invoices"."lpo_number") <= 30)
);
--> statement-breakpoint
CREATE TABLE "city_ledger_receipts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"statement_line_id" uuid NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"received_on" date NOT NULL,
	"property_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"by_member_id" uuid NOT NULL,
	"by_name" text NOT NULL,
	"device_id" uuid,
	"idempotency_key" uuid NOT NULL,
	"release_kind" "city_ledger_receipt_release",
	"reversed_at" timestamp with time zone,
	"reversed_by_member_id" uuid,
	"reversed_by_name" text,
	"reverse_reason" text,
	"reverse_business_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "city_ledger_receipts_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "city_ledger_receipts_key_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "city_ledger_receipts_amount" CHECK ("city_ledger_receipts"."amount" > 0),
	CONSTRAINT "city_ledger_receipts_currency" CHECK ("city_ledger_receipts"."currency" = 'NGN'),
	CONSTRAINT "city_ledger_receipts_release" CHECK (("city_ledger_receipts"."release_kind" is null) = ("city_ledger_receipts"."reversed_at" is null) and ("city_ledger_receipts"."release_kind" is distinct from 'reverse' or "city_ledger_receipts"."reverse_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "invoice_counters" (
	"entity_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"prefix" text NOT NULL,
	"first_number" integer DEFAULT 1 NOT NULL,
	"next_number" integer DEFAULT 1 NOT NULL,
	"first_issued_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_counters_prefix_unique" UNIQUE("organization_id","prefix"),
	CONSTRAINT "invoice_counters_prefix" CHECK ("invoice_counters"."prefix" ~ '^[A-Z]{2,5}$'),
	CONSTRAINT "invoice_counters_numbers" CHECK ("invoice_counters"."first_number" between 1 and 999999 and "invoice_counters"."next_number" >= "invoice_counters"."first_number")
);
--> statement-breakpoint
CREATE TABLE "corporate_account_counters" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"next_number" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "corporate_account_plans" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"rate_plan_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "corporate_account_plans_unique" UNIQUE("account_id","rate_plan_id")
);
--> statement-breakpoint
CREATE TABLE "corporate_accounts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"name" text NOT NULL,
	"tin" text,
	"rc_number" text,
	"billing_address" text,
	"contact_name" text,
	"contact_phone" text,
	"billing_email" text,
	"pays_for" "corporate_pays_for" DEFAULT 'room_nights' NOT NULL,
	"credit_limit" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"payment_terms_days" integer DEFAULT 30 NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "corporate_accounts_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "corporate_accounts_number_unique" UNIQUE("organization_id","number"),
	CONSTRAINT "corporate_accounts_credit_limit" CHECK ("corporate_accounts"."credit_limit" >= 0),
	CONSTRAINT "corporate_accounts_credit_needs_tin" CHECK ("corporate_accounts"."credit_limit" = 0 or "corporate_accounts"."tin" is not null),
	CONSTRAINT "corporate_accounts_terms" CHECK ("corporate_accounts"."payment_terms_days" between 0 and 120),
	CONSTRAINT "corporate_accounts_currency" CHECK ("corporate_accounts"."currency" = 'NGN'),
	CONSTRAINT "corporate_accounts_name" CHECK (char_length("corporate_accounts"."name") between 2 and 120),
	CONSTRAINT "corporate_accounts_billing_address" CHECK ("corporate_accounts"."billing_address" is null or char_length("corporate_accounts"."billing_address") <= 200)
);
--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT "payments_shift";--> statement-breakpoint
ALTER TABLE "stays" DROP CONSTRAINT "stays_room_nights_folio";--> statement-breakpoint
ALTER TABLE "folios" ADD COLUMN "corporate_account_id" uuid;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "invoice_id" uuid;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "corporate_account_id" uuid;--> statement-breakpoint
ALTER TABLE "stays" ADD COLUMN "routing" "stay_routing" DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "stays" ADD COLUMN "bill_to_account_id" uuid;--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_entity_id_id_unique" UNIQUE("entity_id","id");--> statement-breakpoint
ALTER TABLE "city_ledger_invoices" ADD CONSTRAINT "city_ledger_invoices_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_invoices" ADD CONSTRAINT "city_ledger_invoices_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_invoices" ADD CONSTRAINT "city_ledger_invoices_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_invoices" ADD CONSTRAINT "city_ledger_invoices_account_fk" FOREIGN KEY ("organization_id","account_id") REFERENCES "public"."corporate_accounts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_invoices" ADD CONSTRAINT "city_ledger_invoices_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_invoices" ADD CONSTRAINT "city_ledger_invoices_folio_fk" FOREIGN KEY ("property_id","folio_id") REFERENCES "public"."folios"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_invoices" ADD CONSTRAINT "city_ledger_invoices_payment_fk" FOREIGN KEY ("property_id","payment_id") REFERENCES "public"."payments"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_receipts" ADD CONSTRAINT "city_ledger_receipts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_receipts" ADD CONSTRAINT "city_ledger_receipts_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_receipts" ADD CONSTRAINT "city_ledger_receipts_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_receipts" ADD CONSTRAINT "city_ledger_receipts_account_fk" FOREIGN KEY ("organization_id","account_id") REFERENCES "public"."corporate_accounts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_receipts" ADD CONSTRAINT "city_ledger_receipts_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_receipts" ADD CONSTRAINT "city_ledger_receipts_line_fk" FOREIGN KEY ("organization_id","statement_line_id") REFERENCES "public"."statement_lines"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_receipts" ADD CONSTRAINT "city_ledger_receipts_bank_account_fk" FOREIGN KEY ("entity_id","bank_account_id") REFERENCES "public"."bank_accounts"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_counters" ADD CONSTRAINT "invoice_counters_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_counters" ADD CONSTRAINT "invoice_counters_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_account_counters" ADD CONSTRAINT "corporate_account_counters_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_account_plans" ADD CONSTRAINT "corporate_account_plans_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_account_plans" ADD CONSTRAINT "corporate_account_plans_account_fk" FOREIGN KEY ("organization_id","account_id") REFERENCES "public"."corporate_accounts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_account_plans" ADD CONSTRAINT "corporate_account_plans_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_account_plans" ADD CONSTRAINT "corporate_account_plans_plan_fk" FOREIGN KEY ("property_id","rate_plan_id") REFERENCES "public"."rate_plans"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_accounts" ADD CONSTRAINT "corporate_accounts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "city_ledger_invoices_organization_id_account_id_entity_id_index" ON "city_ledger_invoices" USING btree ("organization_id","account_id","entity_id");--> statement-breakpoint
CREATE INDEX "city_ledger_invoices_organization_id_property_id_issue_date_index" ON "city_ledger_invoices" USING btree ("organization_id","property_id","issue_date");--> statement-breakpoint
CREATE INDEX "city_ledger_invoices_stay_id_index" ON "city_ledger_invoices" USING btree ("stay_id");--> statement-breakpoint
CREATE UNIQUE INDEX "city_ledger_invoices_number_unique" ON "city_ledger_invoices" USING btree ("entity_id","number") WHERE "city_ledger_invoices"."kind" = 'stay';--> statement-breakpoint
CREATE UNIQUE INDEX "city_ledger_invoices_active_folio" ON "city_ledger_invoices" USING btree ("folio_id") WHERE "city_ledger_invoices"."status" = 'issued';--> statement-breakpoint
CREATE INDEX "city_ledger_receipts_organization_id_account_id_entity_id_index" ON "city_ledger_receipts" USING btree ("organization_id","account_id","entity_id");--> statement-breakpoint
CREATE INDEX "city_ledger_receipts_organization_id_property_id_business_date_index" ON "city_ledger_receipts" USING btree ("organization_id","property_id","business_date");--> statement-breakpoint
CREATE UNIQUE INDEX "city_ledger_receipts_active_line" ON "city_ledger_receipts" USING btree ("statement_line_id") WHERE "city_ledger_receipts"."reversed_at" is null;--> statement-breakpoint
CREATE INDEX "invoice_counters_organization_id_index" ON "invoice_counters" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "corporate_account_plans_organization_id_property_id_index" ON "corporate_account_plans" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "corporate_account_plans_rate_plan_id_index" ON "corporate_account_plans" USING btree ("rate_plan_id");--> statement-breakpoint
CREATE INDEX "corporate_accounts_organization_id_index" ON "corporate_accounts" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "corporate_accounts_active_name_unique" ON "corporate_accounts" USING btree ("organization_id",lower("name")) WHERE "corporate_accounts"."archived_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "corporate_accounts_tin_unique" ON "corporate_accounts" USING btree ("organization_id",regexp_replace("tin", '[^0-9]', '', 'g')) WHERE "corporate_accounts"."tin" is not null;--> statement-breakpoint
ALTER TABLE "folios" ADD CONSTRAINT "folios_corporate_account_fk" FOREIGN KEY ("organization_id","corporate_account_id") REFERENCES "public"."corporate_accounts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_corporate_account_fk" FOREIGN KEY ("organization_id","corporate_account_id") REFERENCES "public"."corporate_accounts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stays" ADD CONSTRAINT "stays_bill_to_account_fk" FOREIGN KEY ("organization_id","bill_to_account_id") REFERENCES "public"."corporate_accounts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "folios_corporate_account_id_index" ON "folios" USING btree ("corporate_account_id") WHERE "folios"."corporate_account_id" is not null;--> statement-breakpoint
CREATE INDEX "reservations_corporate_account_id_index" ON "reservations" USING btree ("corporate_account_id") WHERE "reservations"."corporate_account_id" is not null;--> statement-breakpoint
CREATE INDEX "stays_bill_to_account_id_index" ON "stays" USING btree ("bill_to_account_id") WHERE "stays"."bill_to_account_id" is not null;--> statement-breakpoint
ALTER TABLE "folios" ADD CONSTRAINT "folios_company_b" CHECK ("folios"."corporate_account_id" is null or "folios"."letter" = 'B');--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_city_ledger" CHECK ("payments"."method"::text <> 'city_ledger' or ("payments"."invoice_id" is not null and "payments"."currency" = 'NGN' and "payments"."shift_id" is null));--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_shift" CHECK ("payments"."shift_id" is not null or ("payments"."method" = 'bank_transfer' and "payments"."direction" = 'out') or "payments"."method"::text = 'city_ledger');--> statement-breakpoint
-- Brick 10's "Room nights to Folio B" becomes routing room_nights (spec: Company folios and routing).
UPDATE "stays" SET "routing" = 'room_nights' WHERE "room_nights_folio" = 'B';--> statement-breakpoint
ALTER TABLE "stays" DROP COLUMN "room_nights_folio";--> statement-breakpoint
-- An issued invoice is frozen (decision 0034): only its void columns are set, once, and its
-- e-invoice columns, once; nothing is ever deleted. Its status follows voided_at (a check), so a
-- void can't be undone. vento_set_once() comes from migration 0026.
CREATE TRIGGER city_ledger_invoices_guard BEFORE UPDATE OR DELETE ON "city_ledger_invoices"
  FOR EACH ROW EXECUTE FUNCTION vento_set_once('~status', 'voided_at', 'voided_by_member_id',
    'voided_by_name', 'void_reason', 'void_business_date', 'einvoice_status', 'einvoice_reference',
    'einvoice_qr', 'einvoice_submitted_at');--> statement-breakpoint
-- A receipt only takes its release (an Undo or a reversal), once, as brick 11's matches.
CREATE TRIGGER city_ledger_receipts_guard BEFORE UPDATE OR DELETE ON "city_ledger_receipts"
  FOR EACH ROW EXECUTE FUNCTION vento_set_once('release_kind', 'reversed_at',
    'reversed_by_member_id', 'reversed_by_name', 'reverse_reason', 'reverse_business_date');--> statement-breakpoint
-- Every company gets invoice numbering: a prefix suggested from its initials (a word in capitals
-- counts whole, three letters at most, as suggestInvoicePrefix), made unique in the group with a
-- letter, and first number 1. Finance changes them on Settings › Companies before the first invoice.
INSERT INTO "invoice_counters" ("entity_id", "organization_id", "prefix")
SELECT x."id", x."organization_id",
  CASE WHEN x."rn" = 1 THEN x."base" ELSE left(x."base", 3) || chr(64 + least(x."rn"::int, 26)) END
FROM (
  SELECT e."id", e."organization_id", s."base",
    row_number() OVER (PARTITION BY e."organization_id", s."base" ORDER BY e."created_at", e."id") AS "rn"
  FROM "entities" e,
  LATERAL (
    SELECT CASE WHEN length(coalesce(b, '')) >= 2 THEN b ELSE rpad(coalesce(b, 'IN'), 2, 'X') END AS "base"
    FROM (
      SELECT left(string_agg(
        CASE WHEN w ~ '^[A-Z]{2,}$' AND w NOT IN ('LTD', 'LIMITED', 'PLC', 'NIG', 'NIGERIA')
          THEN w ELSE upper(left(w, 1)) END, '' ORDER BY ord), 3) AS b
      FROM regexp_split_to_table(regexp_replace(e."name", '[^A-Za-z ]', ' ', 'g'), '\s+')
        WITH ORDINALITY AS t(w, ord)
      WHERE w <> ''
    ) i
  ) s
) x
ON CONFLICT ("entity_id") DO NOTHING;
