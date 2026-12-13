CREATE TYPE "public"."blacklist_action" AS ENUM('blacklisted', 'lifted');--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'blacklisted_guest_booked';--> statement-breakpoint
CREATE TABLE "guest_blacklist_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"guest_id" uuid NOT NULL,
	"action" "blacklist_action" NOT NULL,
	"reason" text NOT NULL,
	"by_member_id" uuid NOT NULL,
	"by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guest_blacklist_events_reason" CHECK (char_length("guest_blacklist_events"."reason") between 5 and 500)
);
--> statement-breakpoint
CREATE TABLE "guest_notes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"guest_id" uuid NOT NULL,
	"body" text NOT NULL,
	"by_member_id" uuid NOT NULL,
	"by_name" text NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guest_notes_body" CHECK (char_length("guest_notes"."body") between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "blacklisted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "blacklist_reason" text;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "blacklisted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "preferences" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "merged_into_id" uuid;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "blacklisted_guest_booked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "block_blacklisted_guests" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "guest_blacklist_events" ADD CONSTRAINT "guest_blacklist_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_blacklist_events" ADD CONSTRAINT "guest_blacklist_events_by_member_id_members_id_fk" FOREIGN KEY ("by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_blacklist_events" ADD CONSTRAINT "guest_blacklist_events_guest_fk" FOREIGN KEY ("organization_id","guest_id") REFERENCES "public"."guests"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_notes" ADD CONSTRAINT "guest_notes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_notes" ADD CONSTRAINT "guest_notes_by_member_id_members_id_fk" FOREIGN KEY ("by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_notes" ADD CONSTRAINT "guest_notes_guest_fk" FOREIGN KEY ("organization_id","guest_id") REFERENCES "public"."guests"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "guest_blacklist_events_organization_id_guest_id_created_at_index" ON "guest_blacklist_events" USING btree ("organization_id","guest_id","created_at");--> statement-breakpoint
CREATE INDEX "guest_blacklist_events_by_member_id_index" ON "guest_blacklist_events" USING btree ("by_member_id");--> statement-breakpoint
CREATE INDEX "guest_notes_organization_id_guest_id_created_at_index" ON "guest_notes" USING btree ("organization_id","guest_id","created_at");--> statement-breakpoint
CREATE INDEX "guest_notes_by_member_id_index" ON "guest_notes" USING btree ("by_member_id");--> statement-breakpoint
ALTER TABLE "guests" ADD CONSTRAINT "guests_merged_into_fk" FOREIGN KEY ("organization_id","merged_into_id") REFERENCES "public"."guests"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "guests_merged_into_id_index" ON "guests" USING btree ("merged_into_id") WHERE "guests"."merged_into_id" is not null;--> statement-breakpoint
CREATE INDEX "guests_blacklisted_index" ON "guests" USING btree ("organization_id") WHERE "guests"."blacklisted";--> statement-breakpoint
CREATE INDEX "reservations_blacklisted_guest_index" ON "reservations" USING btree ("organization_id","property_id") WHERE "reservations"."blacklisted_guest_booked";--> statement-breakpoint
CREATE INDEX "reservations_organization_id_guest_id_arrival_index" ON "reservations" USING btree ("organization_id","guest_id","arrival");--> statement-breakpoint
ALTER TABLE "guests" ADD CONSTRAINT "guests_blacklist" CHECK (("guests"."blacklisted") = ("guests"."blacklist_reason" is not null) and ("guests"."blacklisted") = ("guests"."blacklisted_at" is not null));--> statement-breakpoint
ALTER TABLE "guests" ADD CONSTRAINT "guests_merged_archived" CHECK ("guests"."merged_into_id" is null or "guests"."archived_at" is not null);--> statement-breakpoint
ALTER TABLE "guests" ADD CONSTRAINT "guests_merged_not_self" CHECK ("guests"."merged_into_id" is null or "guests"."merged_into_id" <> "guests"."id");--> statement-breakpoint
ALTER TABLE "guests" ADD CONSTRAINT "guests_preferences" CHECK (cardinality("guests"."preferences") <= 20);--> statement-breakpoint
CREATE TRIGGER guest_blacklist_events_append_only BEFORE UPDATE OR DELETE ON guest_blacklist_events FOR EACH ROW EXECUTE FUNCTION vento_forbid_update_delete();
