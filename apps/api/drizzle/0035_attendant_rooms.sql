CREATE TYPE "public"."checklist_kind" AS ENUM('departure', 'stayover');--> statement-breakpoint
CREATE TYPE "public"."assignment_progress_outcome" AS ENUM('applied', 'unchanged', 'superseded');--> statement-breakpoint
CREATE TYPE "public"."assignment_progress_step" AS ENUM('start', 'done', 'dnd');--> statement-breakpoint
CREATE TABLE "assignment_commands" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"assignment_id" uuid NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"step" "assignment_progress_step" NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL,
	"outcome" "assignment_progress_outcome" NOT NULL,
	"message" text,
	"by_member_id" uuid NOT NULL,
	"device_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assignment_commands_organization_id_idempotency_key_unique" UNIQUE("organization_id","idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "housekeeping_checklists" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"room_type_id" uuid NOT NULL,
	"kind" "checklist_kind" NOT NULL,
	"items" jsonb NOT NULL,
	"item_count" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "housekeeping_checklists_room_type_kind_unique" UNIQUE("room_type_id","kind"),
	CONSTRAINT "housekeeping_checklists_items" CHECK ("housekeeping_checklists"."item_count" between 1 and 20),
	CONSTRAINT "housekeeping_checklists_count" CHECK (jsonb_typeof("housekeeping_checklists"."items") = 'array' and jsonb_array_length("housekeeping_checklists"."items") = "housekeeping_checklists"."item_count")
);
--> statement-breakpoint
ALTER TABLE "assignments" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "assignments" ADD COLUMN "done_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "assignments" ADD COLUMN "dnd_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "vip" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "assignment_commands" ADD CONSTRAINT "assignment_commands_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_commands" ADD CONSTRAINT "assignment_commands_assignment_id_assignments_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."assignments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_commands" ADD CONSTRAINT "assignment_commands_by_member_id_members_id_fk" FOREIGN KEY ("by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_commands" ADD CONSTRAINT "assignment_commands_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_commands" ADD CONSTRAINT "assignment_commands_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "housekeeping_checklists" ADD CONSTRAINT "housekeeping_checklists_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "housekeeping_checklists" ADD CONSTRAINT "housekeeping_checklists_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "housekeeping_checklists" ADD CONSTRAINT "housekeeping_checklists_room_type_fk" FOREIGN KEY ("property_id","room_type_id") REFERENCES "public"."room_types"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assignment_commands_assignment_id_index" ON "assignment_commands" USING btree ("assignment_id");--> statement-breakpoint
CREATE INDEX "assignment_commands_organization_id_property_id_index" ON "assignment_commands" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "housekeeping_checklists_organization_id_index" ON "housekeeping_checklists" USING btree ("organization_id");