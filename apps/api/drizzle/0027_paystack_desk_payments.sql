CREATE TYPE "public"."payment_connection_status" AS ENUM('active', 'disconnected');--> statement-breakpoint
CREATE TYPE "public"."payment_fee_payer" AS ENUM('guest', 'hotel');--> statement-breakpoint
CREATE TYPE "public"."payment_request_kind" AS ENUM('transfer', 'card');--> statement-breakpoint
CREATE TYPE "public"."payment_request_status" AS ENUM('waiting', 'paid', 'expired', 'stopped', 'failed');--> statement-breakpoint
CREATE TYPE "public"."provider_event_outcome" AS ENUM('recorded', 'duplicate', 'not_ours', 'ignored', 'error');--> statement-breakpoint
CREATE TYPE "public"."payment_provider_kind" AS ENUM('paystack', 'demo');--> statement-breakpoint
CREATE TYPE "public"."payment_provider_mode" AS ENUM('live', 'test');--> statement-breakpoint
ALTER TYPE "public"."payment_take_method" ADD VALUE 'paystack';--> statement-breakpoint
ALTER TYPE "public"."set_aside_category" ADD VALUE 'paystack_settlement';--> statement-breakpoint
CREATE TABLE "payment_provider_connections" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"provider" "payment_provider_kind" NOT NULL,
	"mode" "payment_provider_mode" NOT NULL,
	"secret_key_sealed" text NOT NULL,
	"previous_key_sealed" text,
	"previous_key_until" timestamp with time zone,
	"key_last4" char(4) NOT NULL,
	"business_name" text NOT NULL,
	"webhook_token_hash" text NOT NULL,
	"webhook_token_sealed" text NOT NULL,
	"pays_into_bank_account_id" uuid NOT NULL,
	"fee_payer" "payment_fee_payer" DEFAULT 'guest' NOT NULL,
	"status" "payment_connection_status" DEFAULT 'active' NOT NULL,
	"connected_by_member_id" uuid NOT NULL,
	"connected_by_name" text NOT NULL,
	"disconnected_at" timestamp with time zone,
	"disconnect_reason" text,
	"last_event_at" timestamp with time zone,
	"overpaid_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_provider_connections_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "payment_provider_connections_token_unique" UNIQUE("webhook_token_hash"),
	CONSTRAINT "payment_provider_connections_disconnected" CHECK (("payment_provider_connections"."status"::text = 'disconnected') = ("payment_provider_connections"."disconnected_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "payment_provider_fee_rates" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"percent" numeric(6, 4) NOT NULL,
	"flat" numeric(14, 2) NOT NULL,
	"flat_waived_below" numeric(14, 2) NOT NULL,
	"cap" numeric(14, 2) NOT NULL,
	"effective_from" date NOT NULL,
	"source" text NOT NULL,
	"checked_on" date NOT NULL,
	"by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_provider_fee_rates_from_unique" UNIQUE("connection_id","effective_from"),
	CONSTRAINT "payment_provider_fee_rates_values" CHECK ("payment_provider_fee_rates"."percent" >= 0 and "payment_provider_fee_rates"."percent" < 20 and "payment_provider_fee_rates"."flat" >= 0 and "payment_provider_fee_rates"."flat_waived_below" >= 0 and "payment_provider_fee_rates"."cap" >= 0)
);
--> statement-breakpoint
CREATE TABLE "payment_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"folio_id" uuid NOT NULL,
	"reservation_id" uuid NOT NULL,
	"stay_id" uuid NOT NULL,
	"shift_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"member_name" text NOT NULL,
	"device_id" uuid,
	"connection_id" uuid NOT NULL,
	"kind" "payment_request_kind" NOT NULL,
	"reference" text NOT NULL,
	"applied" numeric(14, 2) NOT NULL,
	"guest_fee" numeric(14, 2) NOT NULL,
	"gross" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"fee_payer" "payment_fee_payer" NOT NULL,
	"fee_rate_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"status" "payment_request_status" DEFAULT 'waiting' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"account_number" text,
	"bank_name" text,
	"account_name" text,
	"checkout_url" text,
	"payment_id" uuid,
	"walk_in" boolean DEFAULT false NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"stopped_by_name" text,
	"stopped_at" timestamp with time zone,
	"failed_code" text,
	"next_check_at" timestamp with time zone,
	"last_check_at" timestamp with time zone,
	"checks" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_requests_reference_unique" UNIQUE("reference"),
	CONSTRAINT "payment_requests_key_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "payment_requests_payment_unique" UNIQUE("payment_id"),
	CONSTRAINT "payment_requests_currency" CHECK ("payment_requests"."currency" = 'NGN'),
	CONSTRAINT "payment_requests_amounts" CHECK ("payment_requests"."applied" > 0 and "payment_requests"."guest_fee" >= 0 and "payment_requests"."gross" = "payment_requests"."applied" + "payment_requests"."guest_fee"),
	CONSTRAINT "payment_requests_paid" CHECK (("payment_requests"."status"::text = 'paid') = ("payment_requests"."payment_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "provider_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"provider" "payment_provider_kind" NOT NULL,
	"type" text NOT NULL,
	"provider_event_key" text NOT NULL,
	"reference" text,
	"raw_body" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	"outcome" "provider_event_outcome",
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_events_unique" UNIQUE("connection_id","type","provider_event_key")
);
--> statement-breakpoint
CREATE TABLE "provider_settlements" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"provider_settlement_id" text NOT NULL,
	"settled_on" date NOT NULL,
	"net_total" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_settlements_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "provider_settlements_unique" UNIQUE("connection_id","provider_settlement_id")
);
--> statement-breakpoint
ALTER TABLE "statement_line_set_asides" DROP CONSTRAINT "statement_line_set_asides_reason";--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "provider_connection_id" uuid;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "provider_reference" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "payment_request_id" uuid;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "provider_channel" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "guest_fee" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "gross_paid" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "provider_fee" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "card_brand" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "card_last4" char(4);--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "sender_bank" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "amount_differed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "late" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "statement_line_set_asides" ADD COLUMN "provider_settlement_id" uuid;--> statement-breakpoint
ALTER TABLE "payment_provider_connections" ADD CONSTRAINT "payment_provider_connections_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_provider_connections" ADD CONSTRAINT "payment_provider_connections_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_provider_connections" ADD CONSTRAINT "payment_provider_connections_account_fk" FOREIGN KEY ("organization_id","pays_into_bank_account_id") REFERENCES "public"."bank_accounts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_provider_fee_rates" ADD CONSTRAINT "payment_provider_fee_rates_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_provider_fee_rates" ADD CONSTRAINT "payment_provider_fee_rates_connection_fk" FOREIGN KEY ("organization_id","connection_id") REFERENCES "public"."payment_provider_connections"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_folio_fk" FOREIGN KEY ("property_id","folio_id") REFERENCES "public"."folios"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_shift_fk" FOREIGN KEY ("property_id","shift_id") REFERENCES "public"."cashier_shifts"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_connection_fk" FOREIGN KEY ("organization_id","connection_id") REFERENCES "public"."payment_provider_connections"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_fee_rate_fk" FOREIGN KEY ("fee_rate_id") REFERENCES "public"."payment_provider_fee_rates"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_events" ADD CONSTRAINT "provider_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_events" ADD CONSTRAINT "provider_events_connection_fk" FOREIGN KEY ("organization_id","connection_id") REFERENCES "public"."payment_provider_connections"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_settlements" ADD CONSTRAINT "provider_settlements_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_settlements" ADD CONSTRAINT "provider_settlements_connection_fk" FOREIGN KEY ("organization_id","connection_id") REFERENCES "public"."payment_provider_connections"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_provider_connections_organization_id_entity_id_index" ON "payment_provider_connections" USING btree ("organization_id","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_provider_connections_one_active" ON "payment_provider_connections" USING btree ("entity_id") WHERE "payment_provider_connections"."status" = 'active';--> statement-breakpoint
CREATE INDEX "payment_provider_fee_rates_organization_id_index" ON "payment_provider_fee_rates" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "payment_requests_organization_id_property_id_index" ON "payment_requests" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "payment_requests_folio_id_index" ON "payment_requests" USING btree ("folio_id");--> statement-breakpoint
CREATE INDEX "payment_requests_next_check_at_index" ON "payment_requests" USING btree ("next_check_at");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_requests_one_waiting" ON "payment_requests" USING btree ("folio_id") WHERE "payment_requests"."status" = 'waiting';--> statement-breakpoint
CREATE INDEX "provider_events_organization_id_connection_id_index" ON "provider_events" USING btree ("organization_id","connection_id");--> statement-breakpoint
CREATE INDEX "provider_events_reference_index" ON "provider_events" USING btree ("reference");--> statement-breakpoint
CREATE INDEX "provider_settlements_organization_id_connection_id_index" ON "provider_settlements" USING btree ("organization_id","connection_id");--> statement-breakpoint
CREATE UNIQUE INDEX "statement_line_set_asides_provider_settlement" ON "statement_line_set_asides" USING btree ("provider_settlement_id") WHERE "statement_line_set_asides"."released_at" is null;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_provider_reference_unique" UNIQUE("provider_connection_id","provider_reference");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_paystack" CHECK (("payments"."method"::text = 'paystack') = ("payments"."payment_request_id" is not null and "payments"."provider_connection_id" is not null and "payments"."provider_reference" is not null and "payments"."gross_paid" is not null));--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_provider_channel" CHECK ("payments"."provider_channel" is null or "payments"."provider_channel" in ('bank_transfer', 'card'));--> statement-breakpoint
ALTER TABLE "statement_line_set_asides" ADD CONSTRAINT "statement_line_set_asides_provider_settlement_fields" CHECK (("statement_line_set_asides"."category"::text = 'paystack_settlement') = ("statement_line_set_asides"."provider_settlement_id" is not null));--> statement-breakpoint
ALTER TABLE "statement_line_set_asides" ADD CONSTRAINT "statement_line_set_asides_reason" CHECK ("statement_line_set_asides"."auto" or "statement_line_set_asides"."category"::text in ('terminal_settlement', 'paystack_settlement') or "statement_line_set_asides"."reason" is not null);--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_payment_request_fk" FOREIGN KEY ("payment_request_id") REFERENCES "public"."payment_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_payment_fk" FOREIGN KEY ("property_id","payment_id") REFERENCES "public"."payments"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_line_set_asides" ADD CONSTRAINT "statement_line_set_asides_provider_settlement_fk" FOREIGN KEY ("organization_id","provider_settlement_id") REFERENCES "public"."provider_settlements"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- Fee rate versions are never edited in place or deleted: a new version is added.
CREATE TRIGGER payment_provider_fee_rates_append_only BEFORE UPDATE OR DELETE ON "payment_provider_fee_rates"
  FOR EACH ROW EXECUTE FUNCTION vento_forbid_update_delete();--> statement-breakpoint
-- A request's amounts, folio, shift and reference are fixed; its status only moves forward:
-- waiting → paid | expired | stopped | failed, and expired or stopped → paid (a late payment).
CREATE FUNCTION vento_payment_request_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Payment requests are never deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.applied <> OLD.applied OR NEW.guest_fee <> OLD.guest_fee OR NEW.gross <> OLD.gross
    OR NEW.folio_id <> OLD.folio_id OR NEW.shift_id <> OLD.shift_id
    OR NEW.reference <> OLD.reference OR NEW.connection_id <> OLD.connection_id
    OR NEW.organization_id <> OLD.organization_id OR NEW.property_id <> OLD.property_id THEN
    RAISE EXCEPTION 'A payment request''s amounts and folio are fixed.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status::text <> OLD.status::text AND NOT (
    OLD.status::text = 'waiting'
    OR (OLD.status::text IN ('expired', 'stopped') AND NEW.status::text = 'paid')
  ) THEN
    RAISE EXCEPTION 'A payment request can''t go from % to %.', OLD.status, NEW.status
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.payment_id IS NOT NULL AND NEW.payment_id IS DISTINCT FROM OLD.payment_id THEN
    RAISE EXCEPTION 'A paid request keeps its payment.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER payment_requests_guard BEFORE UPDATE OR DELETE ON "payment_requests"
  FOR EACH ROW EXECUTE FUNCTION vento_payment_request_guard();--> statement-breakpoint
-- Events Paystack sent are kept (raw, as the payments' evidence); only their processing changes.
CREATE FUNCTION vento_provider_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Provider events are never deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.raw_body <> OLD.raw_body OR NEW.type <> OLD.type
    OR NEW.provider_event_key <> OLD.provider_event_key THEN
    RAISE EXCEPTION 'A provider event''s body is kept as received.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER provider_events_guard BEFORE UPDATE OR DELETE ON "provider_events"
  FOR EACH ROW EXECUTE FUNCTION vento_provider_event_guard();
