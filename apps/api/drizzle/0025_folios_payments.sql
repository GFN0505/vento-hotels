CREATE TYPE "public"."transfer_confirmation_how" AS ENUM('direct', 'here', 'inbox');--> statement-breakpoint
CREATE TYPE "public"."folio_letter" AS ENUM('A', 'B');--> statement-breakpoint
CREATE TYPE "public"."folio_status" AS ENUM('open', 'settled', 'closed');--> statement-breakpoint
CREATE TYPE "public"."payment_direction" AS ENUM('in', 'out');--> statement-breakpoint
CREATE TYPE "public"."payment_take_method" AS ENUM('cash', 'bank_transfer', 'pos_terminal');--> statement-breakpoint
CREATE TYPE "public"."posting_kind" AS ENUM('charge', 'payment', 'refund', 'reversal');--> statement-breakpoint
CREATE TYPE "public"."reversal_kind" AS ENUM('undo', 'void', 'correction', 'move');--> statement-breakpoint
ALTER TYPE "public"."approval_kind" ADD VALUE 'refund';--> statement-breakpoint
ALTER TYPE "public"."approval_kind" ADD VALUE 'posting_void';--> statement-breakpoint
ALTER TYPE "public"."approval_kind" ADD VALUE 'transfer_confirmation';--> statement-breakpoint
ALTER TYPE "public"."reservation_change_kind" ADD VALUE 'check_out';--> statement-breakpoint
ALTER TYPE "public"."reservation_change_kind" ADD VALUE 'check_out_reverse';--> statement-breakpoint
CREATE TABLE "folio_commands" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"kind" text NOT NULL,
	"request_hash" text NOT NULL,
	"result" jsonb NOT NULL,
	"by_member_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "folio_commands_key_unique" UNIQUE("organization_id","idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "folio_postings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"folio_id" uuid NOT NULL,
	"kind" "posting_kind" NOT NULL,
	"charge_code" text,
	"department" text,
	"tax_category" text,
	"description" text,
	"qty" integer,
	"unit_gross" numeric(14, 2),
	"gross" numeric(14, 2) NOT NULL,
	"net" numeric(14, 2) NOT NULL,
	"rounding" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"business_date" date NOT NULL,
	"service_date" date,
	"stay_night_id" uuid,
	"penalty_id" uuid,
	"payment_id" uuid,
	"reverses_id" uuid,
	"reversal_kind" "reversal_kind",
	"moved_from_id" uuid,
	"reason" text,
	"reference" text,
	"source" text NOT NULL,
	"by_member_id" uuid NOT NULL,
	"by_name" text NOT NULL,
	"device_id" uuid,
	"approval_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "folio_postings_property_id_id_unique" UNIQUE("property_id","id"),
	CONSTRAINT "folio_postings_reverses_unique" UNIQUE("reverses_id"),
	CONSTRAINT "folio_postings_reversal" CHECK (("folio_postings"."kind" = 'reversal') = ("folio_postings"."reverses_id" is not null)),
	CONSTRAINT "folio_postings_reversal_kind" CHECK (("folio_postings"."reverses_id" is null) = ("folio_postings"."reversal_kind" is null)),
	CONSTRAINT "folio_postings_currency" CHECK ("folio_postings"."currency" = 'NGN'),
	CONSTRAINT "folio_postings_qty" CHECK ("folio_postings"."qty" is null or "folio_postings"."qty" between 1 and 99),
	CONSTRAINT "folio_postings_description" CHECK ("folio_postings"."description" is null or char_length("folio_postings"."description") <= 80)
);
--> statement-breakpoint
CREATE TABLE "folios" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"reservation_id" uuid NOT NULL,
	"stay_id" uuid NOT NULL,
	"letter" "folio_letter" NOT NULL,
	"number" text NOT NULL,
	"payer_name" text,
	"status" "folio_status" DEFAULT 'open' NOT NULL,
	"settled_at" timestamp with time zone,
	"settled_business_date" date,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "folios_property_id_id_unique" UNIQUE("property_id","id"),
	CONSTRAINT "folios_stay_letter_unique" UNIQUE("stay_id","letter"),
	CONSTRAINT "folios_payer_name" CHECK ("folios"."payer_name" is null or char_length("folios"."payer_name") between 1 and 60),
	CONSTRAINT "folios_settled" CHECK ("folios"."status" = 'open' or ("folios"."settled_at" is not null and "folios"."settled_business_date" is not null)),
	CONSTRAINT "folios_currency" CHECK ("folios"."currency" = 'NGN')
);
--> statement-breakpoint
CREATE TABLE "payment_confirmations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"confirmed_by_member_id" uuid NOT NULL,
	"confirmed_by_name" text NOT NULL,
	"approval_id" uuid,
	"how" "transfer_confirmation_how" NOT NULL,
	"business_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_confirmations_payment_unique" UNIQUE("payment_id")
);
--> statement-breakpoint
CREATE TABLE "payment_references" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"method" "payment_take_method" NOT NULL,
	"terminal_key" uuid NOT NULL,
	"reference" text NOT NULL,
	"payment_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_references_unique" UNIQUE("organization_id","method","terminal_key","reference")
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"folio_id" uuid NOT NULL,
	"shift_id" uuid,
	"direction" "payment_direction" NOT NULL,
	"method" "payment_take_method" NOT NULL,
	"currency" char(3) NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"fx_rate" numeric(14, 4),
	"fx_source" "fx_rate_source",
	"fx_rate_date" date,
	"amount_ngn" numeric(14, 2) NOT NULL,
	"change_ngn" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"pos_terminal_id" uuid,
	"bank_account_id" uuid,
	"reference" text,
	"sender_name" text,
	"guest_bank" text,
	"guest_account_last4" char(4),
	"guest_account_name" text,
	"original_payment_id" uuid,
	"reverses_id" uuid,
	"market_reason" text,
	"deposit" boolean DEFAULT false NOT NULL,
	"by_member_id" uuid NOT NULL,
	"by_name" text NOT NULL,
	"device_id" uuid,
	"business_date" date NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_property_id_id_unique" UNIQUE("property_id","id"),
	CONSTRAINT "payments_reverses_unique" UNIQUE("reverses_id"),
	CONSTRAINT "payments_shift" CHECK ("payments"."shift_id" is not null or ("payments"."method" = 'bank_transfer' and "payments"."direction" = 'out')),
	CONSTRAINT "payments_currency" CHECK ("payments"."currency" in ('NGN','USD','GBP','EUR')),
	CONSTRAINT "payments_amounts" CHECK ("payments"."amount" > 0 and "payments"."amount_ngn" >= 0 and "payments"."change_ngn" >= 0),
	CONSTRAINT "payments_fx" CHECK (("payments"."currency" = 'NGN') = ("payments"."fx_rate" is null) and ("payments"."fx_rate" is null) = ("payments"."fx_source" is null) and ("payments"."fx_rate" is null) = ("payments"."fx_rate_date" is null)),
	CONSTRAINT "payments_terminal" CHECK (("payments"."method" = 'pos_terminal') = ("payments"."pos_terminal_id" is not null)),
	CONSTRAINT "payments_reference" CHECK ("payments"."direction" = 'out' or "payments"."reverses_id" is not null or "payments"."method" = 'cash' or "payments"."reference" is not null),
	CONSTRAINT "payments_market_reason" CHECK ("payments"."fx_source" is distinct from 'market' or "payments"."market_reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "posting_tax_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"posting_id" uuid NOT NULL,
	"tax_id" uuid NOT NULL,
	"tax_rate_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"rate_percent" numeric(7, 4) NOT NULL,
	"base" numeric(14, 2) NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "room_night_charges" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"stay_id" uuid NOT NULL,
	"stay_night_id" uuid NOT NULL,
	"generation" integer DEFAULT 1 NOT NULL,
	"posting_id" uuid NOT NULL,
	"meal_posting_id" uuid,
	"reversal_posting_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "room_night_charges_generation_unique" UNIQUE("stay_night_id","generation")
);
--> statement-breakpoint
ALTER TABLE "penalties" ADD COLUMN "posting_id" uuid;--> statement-breakpoint
ALTER TABLE "stays" ADD COLUMN "room_nights_folio" char(1) DEFAULT 'A' NOT NULL;--> statement-breakpoint
ALTER TABLE "stays" ADD COLUMN "checked_out_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "stays" ADD COLUMN "checked_out_by_member_id" uuid;--> statement-breakpoint
ALTER TABLE "stays" ADD COLUMN "checked_out_by_name" text;--> statement-breakpoint
ALTER TABLE "stays" ADD COLUMN "checked_out_device_id" uuid;--> statement-breakpoint
ALTER TABLE "stays" ADD COLUMN "checked_out_business_date" date;--> statement-breakpoint
ALTER TABLE "stays" ADD COLUMN "pay_later_reason" text;--> statement-breakpoint
ALTER TABLE "folio_commands" ADD CONSTRAINT "folio_commands_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folio_postings" ADD CONSTRAINT "folio_postings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folio_postings" ADD CONSTRAINT "folio_postings_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folio_postings" ADD CONSTRAINT "folio_postings_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folio_postings" ADD CONSTRAINT "folio_postings_folio_fk" FOREIGN KEY ("property_id","folio_id") REFERENCES "public"."folios"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folio_postings" ADD CONSTRAINT "folio_postings_payment_fk" FOREIGN KEY ("property_id","payment_id") REFERENCES "public"."payments"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folios" ADD CONSTRAINT "folios_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folios" ADD CONSTRAINT "folios_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folios" ADD CONSTRAINT "folios_stay_fk" FOREIGN KEY ("property_id","stay_id") REFERENCES "public"."stays"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folios" ADD CONSTRAINT "folios_reservation_fk" FOREIGN KEY ("property_id","reservation_id") REFERENCES "public"."reservations"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_confirmations" ADD CONSTRAINT "payment_confirmations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_confirmations" ADD CONSTRAINT "payment_confirmations_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_confirmations" ADD CONSTRAINT "payment_confirmations_payment_fk" FOREIGN KEY ("property_id","payment_id") REFERENCES "public"."payments"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_references" ADD CONSTRAINT "payment_references_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_folio_fk" FOREIGN KEY ("property_id","folio_id") REFERENCES "public"."folios"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_shift_fk" FOREIGN KEY ("property_id","shift_id") REFERENCES "public"."cashier_shifts"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_terminal_fk" FOREIGN KEY ("property_id","pos_terminal_id") REFERENCES "public"."pos_terminals"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_bank_account_fk" FOREIGN KEY ("organization_id","bank_account_id") REFERENCES "public"."bank_accounts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posting_tax_lines" ADD CONSTRAINT "posting_tax_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posting_tax_lines" ADD CONSTRAINT "posting_tax_lines_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posting_tax_lines" ADD CONSTRAINT "posting_tax_lines_posting_fk" FOREIGN KEY ("property_id","posting_id") REFERENCES "public"."folio_postings"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_night_charges" ADD CONSTRAINT "room_night_charges_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_night_charges" ADD CONSTRAINT "room_night_charges_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_night_charges" ADD CONSTRAINT "room_night_charges_night_fk" FOREIGN KEY ("stay_night_id") REFERENCES "public"."stay_nights"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "folio_commands_organization_id_property_id_index" ON "folio_commands" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "folio_postings_organization_id_property_id_business_date_index" ON "folio_postings" USING btree ("organization_id","property_id","business_date");--> statement-breakpoint
CREATE INDEX "folio_postings_folio_id_business_date_index" ON "folio_postings" USING btree ("folio_id","business_date");--> statement-breakpoint
CREATE INDEX "folio_postings_payment_id_index" ON "folio_postings" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "folio_postings_penalty_id_index" ON "folio_postings" USING btree ("penalty_id");--> statement-breakpoint
CREATE INDEX "folio_postings_stay_night_id_index" ON "folio_postings" USING btree ("stay_night_id");--> statement-breakpoint
CREATE INDEX "folios_organization_id_property_id_index" ON "folios" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "folios_reservation_id_index" ON "folios" USING btree ("reservation_id");--> statement-breakpoint
CREATE INDEX "payment_confirmations_organization_id_property_id_index" ON "payment_confirmations" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "payment_references_payment_id_index" ON "payment_references" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "payments_organization_id_property_id_business_date_index" ON "payments" USING btree ("organization_id","property_id","business_date");--> statement-breakpoint
CREATE INDEX "payments_folio_id_index" ON "payments" USING btree ("folio_id");--> statement-breakpoint
CREATE INDEX "payments_shift_id_index" ON "payments" USING btree ("shift_id");--> statement-breakpoint
CREATE INDEX "payments_pos_terminal_id_index" ON "payments" USING btree ("pos_terminal_id");--> statement-breakpoint
CREATE INDEX "payments_bank_account_id_index" ON "payments" USING btree ("bank_account_id");--> statement-breakpoint
CREATE INDEX "posting_tax_lines_organization_id_property_id_index" ON "posting_tax_lines" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "posting_tax_lines_posting_id_index" ON "posting_tax_lines" USING btree ("posting_id");--> statement-breakpoint
CREATE INDEX "room_night_charges_organization_id_property_id_index" ON "room_night_charges" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "room_night_charges_stay_id_index" ON "room_night_charges" USING btree ("stay_id");--> statement-breakpoint
CREATE UNIQUE INDEX "room_night_charges_once_per_night" ON "room_night_charges" USING btree ("stay_night_id") WHERE "room_night_charges"."reversal_posting_id" is null;--> statement-breakpoint
ALTER TABLE "stays" ADD CONSTRAINT "stays_checked_out_device_id_devices_id_fk" FOREIGN KEY ("checked_out_device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stays_organization_id_property_id_checked_out_business_date_index" ON "stays" USING btree ("organization_id","property_id","checked_out_business_date");--> statement-breakpoint
ALTER TABLE "penalties" ADD CONSTRAINT "penalties_charged" CHECK ("penalties"."status" <> 'charged' or "penalties"."posting_id" is not null);--> statement-breakpoint
ALTER TABLE "stays" ADD CONSTRAINT "stays_room_nights_folio" CHECK ("stays"."room_nights_folio" in ('A', 'B'));--> statement-breakpoint
-- Stays written as checked out before check-out existed (pre-go-live data: the demo's October stay)
-- get who and when from their departure, so the new check holds.
UPDATE "stays" SET "checked_out_at" = "updated_at", "checked_out_by_name" = 'Before Vento check-out',
  "checked_out_business_date" = "departure"
  WHERE "status" = 'checked_out' AND "checked_out_at" IS NULL;--> statement-breakpoint
ALTER TABLE "stays" ADD CONSTRAINT "stays_checked_out" CHECK ("stays"."status" <> 'checked_out' or ("stays"."checked_out_at" is not null and "stays"."checked_out_by_name" is not null and "stays"."checked_out_business_date" is not null));;--> statement-breakpoint
-- Money is append-only (decision 0004): postings, their tax lines, payments and transfer
-- confirmations are never updated or deleted. A correction is a linked reversal.
CREATE TRIGGER folio_postings_append_only BEFORE UPDATE OR DELETE ON "folio_postings"
  FOR EACH ROW EXECUTE FUNCTION vento_forbid_update_delete();--> statement-breakpoint
CREATE TRIGGER posting_tax_lines_append_only BEFORE UPDATE OR DELETE ON "posting_tax_lines"
  FOR EACH ROW EXECUTE FUNCTION vento_forbid_update_delete();--> statement-breakpoint
CREATE TRIGGER payments_append_only BEFORE UPDATE OR DELETE ON "payments"
  FOR EACH ROW EXECUTE FUNCTION vento_forbid_update_delete();--> statement-breakpoint
CREATE TRIGGER payment_confirmations_append_only BEFORE UPDATE OR DELETE ON "payment_confirmations"
  FOR EACH ROW EXECUTE FUNCTION vento_forbid_update_delete();--> statement-breakpoint
-- A folio is never deleted; only its status (open ⇄ settled → closed) and payer name change.
CREATE OR REPLACE FUNCTION vento_folio_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A folio can''t be deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.id <> OLD.id OR NEW.organization_id <> OLD.organization_id
    OR NEW.property_id <> OLD.property_id OR NEW.stay_id <> OLD.stay_id
    OR NEW.reservation_id <> OLD.reservation_id OR NEW.letter <> OLD.letter
    OR NEW.number <> OLD.number OR NEW.currency <> OLD.currency THEN
    RAISE EXCEPTION 'Only a folio''s status and payer can change.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'closed' AND NEW.status <> 'closed' THEN
    RAISE EXCEPTION 'A closed folio can''t reopen.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER folios_guard BEFORE UPDATE OR DELETE ON "folios"
  FOR EACH ROW EXECUTE FUNCTION vento_folio_guard();--> statement-breakpoint
-- A room night's charge row is written once; a correction sets its reversal once (decision 0033).
CREATE OR REPLACE FUNCTION vento_room_night_charge_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A room night charge can''t be deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.reversal_posting_id IS NOT NULL OR NEW.reversal_posting_id IS NULL
    OR NEW.id <> OLD.id OR NEW.stay_night_id <> OLD.stay_night_id
    OR NEW.posting_id <> OLD.posting_id OR NEW.generation <> OLD.generation
    OR NEW.meal_posting_id IS DISTINCT FROM OLD.meal_posting_id
    OR NEW.stay_id <> OLD.stay_id OR NEW.organization_id <> OLD.organization_id
    OR NEW.property_id <> OLD.property_id THEN
    RAISE EXCEPTION 'A room night charge only takes its reversal, once.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER room_night_charges_guard BEFORE UPDATE OR DELETE ON "room_night_charges"
  FOR EACH ROW EXECUTE FUNCTION vento_room_night_charge_guard();