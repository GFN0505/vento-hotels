CREATE TYPE "public"."exception_command" AS ENUM('note', 'reviewed', 'reopened');--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'exception_asked';--> statement-breakpoint
CREATE TABLE "exception_commands" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"follow_up_id" uuid NOT NULL,
	"kind" "exception_command" NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exception_commands_organization_id_idempotency_key_unique" UNIQUE("organization_id","idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "exception_follow_ups" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"exception_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"reviewed_at" timestamp with time zone,
	"reviewed_by_member_id" uuid,
	"reviewed_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exception_follow_ups_exception_unique" UNIQUE("organization_id","property_id","exception_id"),
	CONSTRAINT "exception_follow_ups_reviewed" CHECK (("exception_follow_ups"."reviewed_at" is null) = ("exception_follow_ups"."reviewed_by_name" is null))
);
--> statement-breakpoint
CREATE TABLE "exception_notes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"follow_up_id" uuid NOT NULL,
	"text" text NOT NULL,
	"by_member_id" uuid NOT NULL,
	"by_name" text NOT NULL,
	"to_member_id" uuid,
	"to_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exception_notes_text" CHECK (char_length("exception_notes"."text") between 2 and 500)
);
--> statement-breakpoint
CREATE TABLE "group_settings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"quick_turn_hours" integer DEFAULT 4 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_settings_organization_id_unique" UNIQUE("organization_id"),
	CONSTRAINT "group_settings_quick_turn_hours" CHECK ("group_settings"."quick_turn_hours" between 1 and 12)
);
--> statement-breakpoint
ALTER TABLE "exception_commands" ADD CONSTRAINT "exception_commands_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exception_commands" ADD CONSTRAINT "exception_commands_follow_up_id_exception_follow_ups_id_fk" FOREIGN KEY ("follow_up_id") REFERENCES "public"."exception_follow_ups"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exception_follow_ups" ADD CONSTRAINT "exception_follow_ups_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exception_follow_ups" ADD CONSTRAINT "exception_follow_ups_reviewed_by_member_id_members_id_fk" FOREIGN KEY ("reviewed_by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exception_follow_ups" ADD CONSTRAINT "exception_follow_ups_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exception_notes" ADD CONSTRAINT "exception_notes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exception_notes" ADD CONSTRAINT "exception_notes_follow_up_id_exception_follow_ups_id_fk" FOREIGN KEY ("follow_up_id") REFERENCES "public"."exception_follow_ups"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exception_notes" ADD CONSTRAINT "exception_notes_by_member_id_members_id_fk" FOREIGN KEY ("by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exception_notes" ADD CONSTRAINT "exception_notes_to_member_id_members_id_fk" FOREIGN KEY ("to_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_settings" ADD CONSTRAINT "group_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "exception_commands_follow_up_id_index" ON "exception_commands" USING btree ("follow_up_id");--> statement-breakpoint
CREATE INDEX "exception_follow_ups_organization_id_property_id_business_date_index" ON "exception_follow_ups" USING btree ("organization_id","property_id","business_date");--> statement-breakpoint
CREATE INDEX "exception_notes_organization_id_index" ON "exception_notes" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "exception_notes_follow_up_id_created_at_index" ON "exception_notes" USING btree ("follow_up_id","created_at");--> statement-breakpoint
-- Notes on an exception are append-only (spec: stage-2-quick-turns.md).
CREATE TRIGGER exception_notes_insert_only BEFORE UPDATE OR DELETE ON "exception_notes"
  FOR EACH ROW EXECUTE FUNCTION vento_forbid_update_delete();
