CREATE TYPE "public"."guest_message_channel" AS ENUM('whatsapp', 'sms', 'email');--> statement-breakpoint
CREATE TYPE "public"."guest_message_kind" AS ENUM('confirmation', 'pre_arrival', 'review_request');--> statement-breakpoint
CREATE TYPE "public"."guest_message_status" AS ENUM('queued', 'sent', 'delivered', 'read', 'failed', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."whatsapp_connection_status" AS ENUM('not_set_up', 'connected', 'failed');--> statement-breakpoint
CREATE TYPE "public"."whatsapp_template_status" AS ENUM('not_set_up', 'pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TABLE "guest_message_settings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"reply_to" text,
	"sms_sender_id" text DEFAULT 'Vento' NOT NULL,
	"review_link" text,
	"whatsapp_status" "whatsapp_connection_status" DEFAULT 'not_set_up' NOT NULL,
	"whatsapp_demo" boolean DEFAULT false NOT NULL,
	"whatsapp_phone_number_id" text,
	"whatsapp_business_account_id" text,
	"whatsapp_token_sealed" text,
	"whatsapp_token_last4" text,
	"whatsapp_display_phone" text,
	"whatsapp_checked_at" timestamp with time zone,
	"whatsapp_problem" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guest_message_settings_sender" CHECK ("guest_message_settings"."sms_sender_id" ~ '^[A-Za-z0-9 ]{3,11}$')
);
--> statement-breakpoint
CREATE TABLE "guest_message_templates" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"kind" "guest_message_kind" NOT NULL,
	"on" boolean DEFAULT false NOT NULL,
	"email_subject" text NOT NULL,
	"email_text" text NOT NULL,
	"sms_text" text NOT NULL,
	"whatsapp_status" "whatsapp_template_status" DEFAULT 'not_set_up' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "guest_messages" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"reservation_id" uuid NOT NULL,
	"guest_id" uuid NOT NULL,
	"kind" "guest_message_kind" NOT NULL,
	"channel" "guest_message_channel",
	"status" "guest_message_status" DEFAULT 'queued' NOT NULL,
	"reason" text,
	"recipient" text,
	"subject" text,
	"body" text,
	"send_after" timestamp with time zone DEFAULT now() NOT NULL,
	"claimed_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"provider_message_id" text,
	"sent_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"read_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"redacted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guest_messages_once" UNIQUE NULLS NOT DISTINCT("reservation_id","kind","channel"),
	CONSTRAINT "guest_messages_channel" CHECK ("guest_messages"."channel" is not null or "guest_messages"."status"::text = 'skipped')
);
--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "review_requests_opted_out_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "guest_message_settings" ADD CONSTRAINT "guest_message_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_message_settings" ADD CONSTRAINT "guest_message_settings_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_message_templates" ADD CONSTRAINT "guest_message_templates_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_message_templates" ADD CONSTRAINT "guest_message_templates_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_messages" ADD CONSTRAINT "guest_messages_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_messages" ADD CONSTRAINT "guest_messages_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_messages" ADD CONSTRAINT "guest_messages_reservation_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_messages" ADD CONSTRAINT "guest_messages_guest_fk" FOREIGN KEY ("organization_id","guest_id") REFERENCES "public"."guests"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "guest_message_settings_property_unique" ON "guest_message_settings" USING btree ("property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "guest_message_settings_whatsapp_number_unique" ON "guest_message_settings" USING btree ("whatsapp_phone_number_id") WHERE "guest_message_settings"."whatsapp_phone_number_id" is not null;--> statement-breakpoint
CREATE INDEX "guest_message_settings_organization_id_index" ON "guest_message_settings" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "guest_message_templates_property_kind_unique" ON "guest_message_templates" USING btree ("property_id","kind");--> statement-breakpoint
CREATE INDEX "guest_message_templates_organization_id_index" ON "guest_message_templates" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "guest_messages_due_index" ON "guest_messages" USING btree ("send_after") WHERE "guest_messages"."status" = 'queued';--> statement-breakpoint
CREATE UNIQUE INDEX "guest_messages_provider_id_unique" ON "guest_messages" USING btree ("channel","provider_message_id") WHERE "guest_messages"."provider_message_id" is not null;--> statement-breakpoint
CREATE INDEX "guest_messages_organization_id_property_id_created_at_index" ON "guest_messages" USING btree ("organization_id","property_id","created_at");--> statement-breakpoint
CREATE INDEX "guest_messages_retention_index" ON "guest_messages" USING btree ("created_at") WHERE "guest_messages"."redacted_at" is null;