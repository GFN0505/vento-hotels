CREATE TYPE "public"."ari_change_kind" AS ENUM('availability', 'rates', 'restrictions');--> statement-breakpoint
CREATE TYPE "public"."channel_provider" AS ENUM('channex', 'demo');--> statement-breakpoint
CREATE TYPE "public"."channel_push_kind" AS ENUM('change', 'full_resync');--> statement-breakpoint
CREATE TYPE "public"."channel_push_status" AS ENUM('queued', 'sending', 'sent', 'retrying', 'failed', 'covered');--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'channels_failing';--> statement-breakpoint
CREATE TABLE "ari_changes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"room_type_id" uuid,
	"rate_plan_id" uuid,
	"kind" "ari_change_kind" NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"push_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ari_changes_range" CHECK ("ari_changes"."from_date" <= "ari_changes"."to_date")
);
--> statement-breakpoint
CREATE TABLE "channel_connections" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"provider" "channel_provider" NOT NULL,
	"connected" boolean DEFAULT true NOT NULL,
	"provider_property_id" text NOT NULL,
	"api_key_sealed" text,
	"api_key_last4" text,
	"channels" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"provider_rooms" jsonb DEFAULT '{"roomTypes":[],"ratePlans":[]}'::jsonb NOT NULL,
	"connected_at" timestamp with time zone,
	"connected_by_name" text,
	"disconnected_at" timestamp with time zone,
	"disconnect_reason" text,
	"last_success_at" timestamp with time zone,
	"failed_attempts" integer DEFAULT 0 NOT NULL,
	"alerted_at" timestamp with time zone,
	"pushing_since" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "channel_mappings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"channel_id" text NOT NULL,
	"room_type_id" uuid NOT NULL,
	"rate_plan_id" uuid NOT NULL,
	"on" boolean DEFAULT false NOT NULL,
	"provider_room_type_id" text,
	"provider_rate_plan_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "channel_pushes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"kind" "channel_push_kind" NOT NULL,
	"status" "channel_push_status" NOT NULL,
	"ranges" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"from_date" date,
	"to_date" date,
	"attempts" integer DEFAULT 0 NOT NULL,
	"message" text,
	"first_failed_at" timestamp with time zone,
	"next_attempt_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"covered_by_id" uuid,
	"values_sent" integer,
	"requested_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ari_changes" ADD CONSTRAINT "ari_changes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ari_changes" ADD CONSTRAINT "ari_changes_push_id_channel_pushes_id_fk" FOREIGN KEY ("push_id") REFERENCES "public"."channel_pushes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ari_changes" ADD CONSTRAINT "ari_changes_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_connections" ADD CONSTRAINT "channel_connections_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_connections" ADD CONSTRAINT "channel_connections_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_mappings" ADD CONSTRAINT "channel_mappings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_mappings" ADD CONSTRAINT "channel_mappings_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_mappings" ADD CONSTRAINT "channel_mappings_room_type_fk" FOREIGN KEY ("property_id","room_type_id") REFERENCES "public"."room_types"("property_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_mappings" ADD CONSTRAINT "channel_mappings_rate_plan_fk" FOREIGN KEY ("property_id","rate_plan_id") REFERENCES "public"."rate_plans"("property_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_pushes" ADD CONSTRAINT "channel_pushes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_pushes" ADD CONSTRAINT "channel_pushes_connection_id_channel_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."channel_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_pushes" ADD CONSTRAINT "channel_pushes_covered_by_id_channel_pushes_id_fk" FOREIGN KEY ("covered_by_id") REFERENCES "public"."channel_pushes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_pushes" ADD CONSTRAINT "channel_pushes_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ari_changes_organization_id_index" ON "ari_changes" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "ari_changes_pending_index" ON "ari_changes" USING btree ("property_id","created_at") WHERE "ari_changes"."push_id" is null;--> statement-breakpoint
CREATE INDEX "ari_changes_push_id_index" ON "ari_changes" USING btree ("push_id");--> statement-breakpoint
CREATE UNIQUE INDEX "channel_connections_property_unique" ON "channel_connections" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "channel_connections_organization_id_index" ON "channel_connections" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "channel_mappings_row_unique" ON "channel_mappings" USING btree ("property_id","channel_id","room_type_id","rate_plan_id");--> statement-breakpoint
CREATE INDEX "channel_mappings_organization_id_index" ON "channel_mappings" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "channel_mappings_room_type_id_index" ON "channel_mappings" USING btree ("room_type_id");--> statement-breakpoint
CREATE INDEX "channel_mappings_rate_plan_id_index" ON "channel_mappings" USING btree ("rate_plan_id");--> statement-breakpoint
CREATE INDEX "channel_pushes_organization_id_property_id_created_at_index" ON "channel_pushes" USING btree ("organization_id","property_id","created_at");--> statement-breakpoint
CREATE INDEX "channel_pushes_due_index" ON "channel_pushes" USING btree ("next_attempt_at") WHERE "channel_pushes"."status" = 'retrying';--> statement-breakpoint
CREATE INDEX "channel_pushes_open_index" ON "channel_pushes" USING btree ("property_id") WHERE "channel_pushes"."status" in ('queued', 'sending', 'retrying');--> statement-breakpoint
CREATE INDEX "channel_pushes_connection_id_index" ON "channel_pushes" USING btree ("connection_id");--> statement-breakpoint
CREATE INDEX "channel_pushes_covered_by_id_index" ON "channel_pushes" USING btree ("covered_by_id");