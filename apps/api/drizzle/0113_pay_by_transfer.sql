CREATE TYPE "public"."transfer_hold_kind" AS ENUM('deposit', 'full');--> statement-breakpoint
CREATE TYPE "public"."transfer_hold_source" AS ENUM('booking_site', 'chat');--> statement-breakpoint
CREATE TYPE "public"."transfer_hold_status" AS ENUM('awaiting', 'confirmed', 'released', 'ended');--> statement-breakpoint
ALTER TYPE "public"."guest_message_kind" ADD VALUE 'transfer_instructions';--> statement-breakpoint
ALTER TYPE "public"."guest_message_kind" ADD VALUE 'transfer_released';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'transfer_said_paid';--> statement-breakpoint
CREATE TABLE "transfer_holds" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"reservation_id" uuid NOT NULL,
	"source" "transfer_hold_source" NOT NULL,
	"kind" "transfer_hold_kind" NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"bank_name" text NOT NULL,
	"account_number" text NOT NULL,
	"account_name" text NOT NULL,
	"hold_until" timestamp with time zone NOT NULL,
	"status" "transfer_hold_status" DEFAULT 'awaiting' NOT NULL,
	"said_paid_at" timestamp with time zone,
	"last_said_paid_at" timestamp with time zone,
	"said_paid_count" integer DEFAULT 0 NOT NULL,
	"confirmed_at" timestamp with time zone,
	"confirmed_by_member_id" uuid,
	"confirmed_by_name" text,
	"payment_id" uuid,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transfer_holds_amount" CHECK ("transfer_holds"."amount" > 0 and "transfer_holds"."currency" = 'NGN'),
	CONSTRAINT "transfer_holds_confirmed" CHECK (("transfer_holds"."status"::text = 'confirmed') = ("transfer_holds"."payment_id" is not null and "transfer_holds"."confirmed_at" is not null and "transfer_holds"."confirmed_by_name" is not null)),
	CONSTRAINT "transfer_holds_ended" CHECK (("transfer_holds"."status"::text in ('released', 'ended')) = ("transfer_holds"."ended_at" is not null)),
	CONSTRAINT "transfer_holds_said_paid" CHECK (("transfer_holds"."said_paid_count" > 0) = ("transfer_holds"."said_paid_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "booking_sites" ADD COLUMN "transfer_on" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "booking_sites" ADD COLUMN "transfer_account_id" uuid;--> statement-breakpoint
ALTER TABLE "booking_sites" ADD COLUMN "transfer_hold_minutes" integer DEFAULT 120 NOT NULL;--> statement-breakpoint
ALTER TABLE "transfer_holds" ADD CONSTRAINT "transfer_holds_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_holds" ADD CONSTRAINT "transfer_holds_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_holds" ADD CONSTRAINT "transfer_holds_reservation_fk" FOREIGN KEY ("property_id","reservation_id") REFERENCES "public"."reservations"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_holds" ADD CONSTRAINT "transfer_holds_bank_account_fk" FOREIGN KEY ("organization_id","bank_account_id") REFERENCES "public"."bank_accounts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_holds" ADD CONSTRAINT "transfer_holds_payment_fk" FOREIGN KEY ("property_id","payment_id") REFERENCES "public"."payments"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "transfer_holds_reservation_unique" ON "transfer_holds" USING btree ("reservation_id");--> statement-breakpoint
CREATE INDEX "transfer_holds_organization_id_index" ON "transfer_holds" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "transfer_holds_bank_account_id_index" ON "transfer_holds" USING btree ("bank_account_id");--> statement-breakpoint
CREATE INDEX "transfer_holds_payment_id_index" ON "transfer_holds" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "transfer_holds_awaiting_index" ON "transfer_holds" USING btree ("organization_id","property_id","hold_until") WHERE "transfer_holds"."status" = 'awaiting';--> statement-breakpoint
CREATE INDEX "transfer_holds_due_index" ON "transfer_holds" USING btree ("hold_until") WHERE "transfer_holds"."status" = 'awaiting';--> statement-breakpoint
ALTER TABLE "booking_sites" ADD CONSTRAINT "booking_sites_transfer_account_fk" FOREIGN KEY ("organization_id","transfer_account_id") REFERENCES "public"."bank_accounts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "booking_sites_transfer_account_id_index" ON "booking_sites" USING btree ("transfer_account_id");--> statement-breakpoint
ALTER TABLE "booking_sites" ADD CONSTRAINT "booking_sites_transfer_hold" CHECK ("booking_sites"."transfer_hold_minutes" between 30 and 1440);