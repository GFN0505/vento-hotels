CREATE TYPE "public"."assignment_status" AS ENUM('pending', 'in_progress', 'done', 'inspected', 'reclean');--> statement-breakpoint
CREATE TABLE "assignments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"room_id" uuid NOT NULL,
	"attendant_member_id" uuid NOT NULL,
	"status" "assignment_status" DEFAULT 'pending' NOT NULL,
	"credits" numeric(3, 1) NOT NULL,
	"assigned_by_member_id" uuid NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assignments_room_shift_unique" UNIQUE("property_id","business_date","room_id"),
	CONSTRAINT "assignments_credits" CHECK ("assignments"."credits" > 0)
);
--> statement-breakpoint
ALTER TABLE "room_types" ADD COLUMN "cleaning_credits" numeric(3, 1) DEFAULT '1.0' NOT NULL;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_attendant_member_id_members_id_fk" FOREIGN KEY ("attendant_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_assigned_by_member_id_members_id_fk" FOREIGN KEY ("assigned_by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_room_fk" FOREIGN KEY ("property_id","room_id") REFERENCES "public"."rooms"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assignments_organization_id_index" ON "assignments" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "assignments_organization_id_property_id_business_date_index" ON "assignments" USING btree ("organization_id","property_id","business_date");--> statement-breakpoint
CREATE INDEX "assignments_attendant_member_id_business_date_index" ON "assignments" USING btree ("attendant_member_id","business_date");--> statement-breakpoint
ALTER TABLE "room_types" ADD CONSTRAINT "room_types_cleaning_credits" CHECK ("room_types"."cleaning_credits" between 0.5 and 5 and mod("room_types"."cleaning_credits" * 2, 1) = 0);