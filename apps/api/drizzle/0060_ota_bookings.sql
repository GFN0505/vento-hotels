CREATE TYPE "public"."channel_event_kind" AS ENUM('new', 'modified', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."channel_event_result" AS ENUM('pending', 'waiting', 'taken', 'overbooked', 'ignored_older', 'ignored_unknown', 'needs_look');--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'channel_booking_received';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'channel_overbooked';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'channel_booking_needs_look';--> statement-breakpoint
CREATE TABLE "channel_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"provider" "channel_provider" NOT NULL,
	"provider_revision_id" text NOT NULL,
	"provider_booking_id" text,
	"kind" "channel_event_kind",
	"channel_name" text,
	"channel_reference" text,
	"revision_at" text,
	"raw" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"result" "channel_event_result" DEFAULT 'pending' NOT NULL,
	"message" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"processed_at" timestamp with time zone,
	"acked_at" timestamp with time zone,
	"reservation_id" uuid,
	"retried_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "channel_connections" ADD COLUMN "webhook_token_hash" text;--> statement-breakpoint
ALTER TABLE "channel_connections" ADD COLUMN "webhook_token_sealed" text;--> statement-breakpoint
ALTER TABLE "channel_connections" ADD COLUMN "last_pulled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "channel_name" text;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "channel_reference" text;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "channel_paid_by" text;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "channel_revision_at" text;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "overbooked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "channel_events" ADD CONSTRAINT "channel_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_events" ADD CONSTRAINT "channel_events_connection_id_channel_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."channel_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_events" ADD CONSTRAINT "channel_events_reservation_id_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_events" ADD CONSTRAINT "channel_events_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "channel_events_revision_unique" ON "channel_events" USING btree ("connection_id","provider_revision_id");--> statement-breakpoint
CREATE INDEX "channel_events_organization_id_property_id_received_at_index" ON "channel_events" USING btree ("organization_id","property_id","received_at");--> statement-breakpoint
CREATE INDEX "channel_events_reference_index" ON "channel_events" USING btree ("property_id","channel_name","channel_reference");--> statement-breakpoint
CREATE INDEX "channel_events_open_index" ON "channel_events" USING btree ("property_id") WHERE "channel_events"."result" in ('pending', 'waiting');--> statement-breakpoint
CREATE INDEX "channel_events_unacked_index" ON "channel_events" USING btree ("connection_id") WHERE "channel_events"."acked_at" is null and "channel_events"."result" not in ('pending', 'waiting');--> statement-breakpoint
CREATE INDEX "channel_events_reservation_id_index" ON "channel_events" USING btree ("reservation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "channel_connections_webhook_token_unique" ON "channel_connections" USING btree ("webhook_token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "reservations_channel_reference_unique" ON "reservations" USING btree ("property_id","channel_name","channel_reference") WHERE "reservations"."channel_reference" is not null;--> statement-breakpoint
CREATE INDEX "reservations_overbooked_index" ON "reservations" USING btree ("organization_id","property_id") WHERE "reservations"."overbooked";--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_channel" CHECK (("reservations"."channel_reference" is null) = ("reservations"."channel_name" is null) and ("reservations"."channel_paid_by" is null or "reservations"."channel_paid_by" in ('ota', 'hotel')));