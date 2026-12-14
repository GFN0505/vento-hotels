CREATE TYPE "public"."credit_note_status" AS ENUM('pending', 'approved', 'rejected', 'withdrawn');--> statement-breakpoint
ALTER TYPE "public"."approval_kind" ADD VALUE 'credit_note';--> statement-breakpoint
ALTER TYPE "public"."ledger_mapping_kind" ADD VALUE 'wht_receivable';--> statement-breakpoint
CREATE TABLE "city_ledger_allocations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"receipt_id" uuid,
	"credit_note_id" uuid,
	"invoice_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"property_id" uuid,
	"business_date" date NOT NULL,
	"by_member_id" uuid,
	"by_name" text NOT NULL,
	"released_at" timestamp with time zone,
	"released_by_name" text,
	"release_business_date" date,
	"release_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "city_ledger_allocations_amount" CHECK ("city_ledger_allocations"."amount" > 0),
	CONSTRAINT "city_ledger_allocations_currency" CHECK ("city_ledger_allocations"."currency" = 'NGN'),
	CONSTRAINT "city_ledger_allocations_source" CHECK (("city_ledger_allocations"."receipt_id" is null) <> ("city_ledger_allocations"."credit_note_id" is null)),
	CONSTRAINT "city_ledger_allocations_release" CHECK (("city_ledger_allocations"."released_at" is null) = ("city_ledger_allocations"."release_business_date" is null))
);
--> statement-breakpoint
CREATE TABLE "city_ledger_wht" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"certificate_number" text,
	"certificate_added_at" timestamp with time zone,
	"certificate_by_name" text,
	"property_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"by_member_id" uuid NOT NULL,
	"by_name" text NOT NULL,
	"released_at" timestamp with time zone,
	"released_by_name" text,
	"release_business_date" date,
	"release_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "city_ledger_wht_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "city_ledger_wht_amount" CHECK ("city_ledger_wht"."amount" > 0),
	CONSTRAINT "city_ledger_wht_currency" CHECK ("city_ledger_wht"."currency" = 'NGN'),
	CONSTRAINT "city_ledger_wht_certificate" CHECK ("city_ledger_wht"."certificate_number" is null or char_length("city_ledger_wht"."certificate_number") between 1 and 40),
	CONSTRAINT "city_ledger_wht_release" CHECK (("city_ledger_wht"."released_at" is null) = ("city_ledger_wht"."release_business_date" is null))
);
--> statement-breakpoint
CREATE TABLE "credit_notes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"reason" text NOT NULL,
	"lines" jsonb NOT NULL,
	"status" "credit_note_status" DEFAULT 'pending' NOT NULL,
	"approval_id" uuid,
	"drafted_by_member_id" uuid NOT NULL,
	"drafted_by_name" text NOT NULL,
	"device_id" uuid,
	"idempotency_key" uuid NOT NULL,
	"number" integer,
	"number_text" text,
	"snapshot" jsonb,
	"content_hash" text,
	"approved_at" timestamp with time zone,
	"approved_by_member_id" uuid,
	"approved_by_name" text,
	"business_date" date,
	"closed_at" timestamp with time zone,
	"closed_by_name" text,
	"close_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_notes_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "credit_notes_key_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "credit_notes_amount" CHECK ("credit_notes"."amount" > 0),
	CONSTRAINT "credit_notes_currency" CHECK ("credit_notes"."currency" = 'NGN'),
	CONSTRAINT "credit_notes_reason" CHECK (char_length("credit_notes"."reason") between 3 and 200),
	CONSTRAINT "credit_notes_approved" CHECK (("credit_notes"."status" = 'approved') = ("credit_notes"."number" is not null and "credit_notes"."number_text" is not null and "credit_notes"."snapshot" is not null and "credit_notes"."content_hash" is not null and "credit_notes"."approved_at" is not null and "credit_notes"."business_date" is not null)),
	CONSTRAINT "credit_notes_closed" CHECK (("credit_notes"."status" in ('rejected', 'withdrawn')) = ("credit_notes"."closed_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "invoice_counters" ADD COLUMN "credit_note_next_number" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "travel_agents" ADD COLUMN "bills_to_account_id" uuid;--> statement-breakpoint
ALTER TABLE "city_ledger_allocations" ADD CONSTRAINT "city_ledger_allocations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_allocations" ADD CONSTRAINT "city_ledger_allocations_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_allocations" ADD CONSTRAINT "city_ledger_allocations_account_fk" FOREIGN KEY ("organization_id","account_id") REFERENCES "public"."corporate_accounts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_allocations" ADD CONSTRAINT "city_ledger_allocations_receipt_fk" FOREIGN KEY ("organization_id","receipt_id") REFERENCES "public"."city_ledger_receipts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_allocations" ADD CONSTRAINT "city_ledger_allocations_credit_note_fk" FOREIGN KEY ("organization_id","credit_note_id") REFERENCES "public"."credit_notes"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_allocations" ADD CONSTRAINT "city_ledger_allocations_invoice_fk" FOREIGN KEY ("organization_id","invoice_id") REFERENCES "public"."city_ledger_invoices"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_wht" ADD CONSTRAINT "city_ledger_wht_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_wht" ADD CONSTRAINT "city_ledger_wht_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_wht" ADD CONSTRAINT "city_ledger_wht_account_fk" FOREIGN KEY ("organization_id","account_id") REFERENCES "public"."corporate_accounts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_wht" ADD CONSTRAINT "city_ledger_wht_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_wht" ADD CONSTRAINT "city_ledger_wht_receipt_fk" FOREIGN KEY ("organization_id","receipt_id") REFERENCES "public"."city_ledger_receipts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_wht" ADD CONSTRAINT "city_ledger_wht_invoice_fk" FOREIGN KEY ("organization_id","invoice_id") REFERENCES "public"."city_ledger_invoices"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_account_fk" FOREIGN KEY ("organization_id","account_id") REFERENCES "public"."corporate_accounts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_invoice_fk" FOREIGN KEY ("organization_id","invoice_id") REFERENCES "public"."city_ledger_invoices"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "city_ledger_allocations_organization_id_account_id_entity_id_index" ON "city_ledger_allocations" USING btree ("organization_id","account_id","entity_id");--> statement-breakpoint
CREATE INDEX "city_ledger_allocations_receipt_id_index" ON "city_ledger_allocations" USING btree ("receipt_id");--> statement-breakpoint
CREATE INDEX "city_ledger_allocations_credit_note_id_index" ON "city_ledger_allocations" USING btree ("credit_note_id");--> statement-breakpoint
CREATE INDEX "city_ledger_allocations_invoice_id_index" ON "city_ledger_allocations" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "city_ledger_wht_organization_id_account_id_entity_id_index" ON "city_ledger_wht" USING btree ("organization_id","account_id","entity_id");--> statement-breakpoint
CREATE INDEX "city_ledger_wht_receipt_id_index" ON "city_ledger_wht" USING btree ("receipt_id");--> statement-breakpoint
CREATE INDEX "city_ledger_wht_invoice_id_index" ON "city_ledger_wht" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "city_ledger_wht_organization_id_property_id_business_date_index" ON "city_ledger_wht" USING btree ("organization_id","property_id","business_date");--> statement-breakpoint
CREATE INDEX "credit_notes_organization_id_account_id_entity_id_index" ON "credit_notes" USING btree ("organization_id","account_id","entity_id");--> statement-breakpoint
CREATE INDEX "credit_notes_invoice_id_index" ON "credit_notes" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "credit_notes_organization_id_property_id_business_date_index" ON "credit_notes" USING btree ("organization_id","property_id","business_date");--> statement-breakpoint
CREATE UNIQUE INDEX "credit_notes_number_unique" ON "credit_notes" USING btree ("entity_id","number") WHERE "credit_notes"."number" is not null;--> statement-breakpoint
ALTER TABLE "travel_agents" ADD CONSTRAINT "travel_agents_bills_to_fk" FOREIGN KEY ("organization_id","bills_to_account_id") REFERENCES "public"."corporate_accounts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "travel_agents_bills_to_account_id_index" ON "travel_agents" USING btree ("bills_to_account_id") WHERE "travel_agents"."bills_to_account_id" is not null;--> statement-breakpoint
ALTER TABLE "invoice_counters" ADD CONSTRAINT "invoice_counters_credit_note_number" CHECK ("invoice_counters"."credit_note_next_number" between 1 and 1000000);--> statement-breakpoint
-- Append-only (decision 0004): an allocation and a WHT row only take their release, once; WHT also
-- takes its certificate once (Awaited until then). A credit note's status moves (pending → approved,
-- rejected or withdrawn, checks keep it from moving back), and its approval, number, snapshot, hash
-- and close are each set once; nothing is deleted. vento_set_once() comes from migration 0026.
CREATE TRIGGER city_ledger_allocations_guard BEFORE UPDATE OR DELETE ON "city_ledger_allocations"
  FOR EACH ROW EXECUTE FUNCTION vento_set_once('released_at', 'released_by_name',
    'release_business_date', 'release_reason');--> statement-breakpoint
CREATE TRIGGER city_ledger_wht_guard BEFORE UPDATE OR DELETE ON "city_ledger_wht"
  FOR EACH ROW EXECUTE FUNCTION vento_set_once('certificate_number', 'certificate_added_at',
    'certificate_by_name', 'released_at', 'released_by_name', 'release_business_date',
    'release_reason');--> statement-breakpoint
CREATE TRIGGER credit_notes_guard BEFORE UPDATE OR DELETE ON "credit_notes"
  FOR EACH ROW EXECUTE FUNCTION vento_set_once('~status', 'approval_id', 'number', 'number_text',
    'snapshot', 'content_hash', 'approved_at', 'approved_by_member_id', 'approved_by_name',
    'business_date', 'closed_at', 'closed_by_name', 'close_reason');--> statement-breakpoint
-- Receipts made before this brick were applied oldest first at read time (Stage 1, 29 Nov). They are
-- frozen here as the allocations that rule gave, so no balance or open amount moves: per company and
-- account, issued invoices in order (issue date; opening balances first by when they were added,
-- then stay invoices by number) and active receipts in order (received date, then when received)
-- are laid end to end, and each receipt pays the invoices its stretch overlaps. Whatever lies beyond
-- the last invoice stays Unallocated. Dated the later of the receipt's and the invoice's dates, so a
-- statement as of an earlier date shows them as the read-time rule did.
INSERT INTO "city_ledger_allocations" ("organization_id", "entity_id", "account_id", "receipt_id",
  "invoice_id", "amount", "property_id", "business_date", "by_member_id", "by_name")
WITH inv AS (
  SELECT i."id", i."organization_id", i."entity_id", i."account_id", i."issue_date",
    sum(i."amount") OVER w - i."amount" AS lo, sum(i."amount") OVER w AS hi
  FROM "city_ledger_invoices" i
  WHERE i."status" = 'issued'
  WINDOW w AS (PARTITION BY i."organization_id", i."entity_id", i."account_id"
    ORDER BY i."issue_date", (i."kind" <> 'opening'),
      CASE WHEN i."kind" = 'opening' THEN date_trunc('milliseconds', i."created_at") END,
      CASE WHEN i."kind" = 'opening' THEN i."id"::text END, i."number"
    ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
), rec AS (
  SELECT r."id", r."organization_id", r."entity_id", r."account_id", r."received_on",
    r."property_id", r."by_member_id", r."by_name",
    sum(r."amount") OVER w - r."amount" AS lo, sum(r."amount") OVER w AS hi
  FROM "city_ledger_receipts" r
  WHERE r."reversed_at" IS NULL
  WINDOW w AS (PARTITION BY r."organization_id", r."entity_id", r."account_id"
    ORDER BY r."received_on", date_trunc('milliseconds', r."created_at"), r."id"::text
    ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
)
SELECT rec."organization_id", rec."entity_id", rec."account_id", rec."id", inv."id",
  least(inv.hi, rec.hi) - greatest(inv.lo, rec.lo), rec."property_id",
  greatest(rec."received_on", inv."issue_date"), rec."by_member_id", rec."by_name"
FROM rec JOIN inv ON inv."organization_id" = rec."organization_id"
  AND inv."entity_id" = rec."entity_id" AND inv."account_id" = rec."account_id"
WHERE least(inv.hi, rec.hi) > greatest(inv.lo, rec.lo)
ORDER BY rec."organization_id", rec."received_on", rec."id", inv.lo;
