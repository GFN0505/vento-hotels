CREATE TYPE "public"."room_discrepancy_kind" AS ENUM('skipper', 'sleeper');--> statement-breakpoint
CREATE TYPE "public"."room_discrepancy_status" AS ENUM('open', 'resolved');--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'room_discrepancy_found';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'room_check_late';--> statement-breakpoint
CREATE TABLE "room_checks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"floor" integer NOT NULL,
	"check_date" date NOT NULL,
	"slot" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"business_date" date NOT NULL,
	"by_member_id" uuid NOT NULL,
	"by_name" text NOT NULL,
	"device_id" uuid,
	"idempotency_key" uuid NOT NULL,
	"marks" jsonb NOT NULL,
	"room_count" integer NOT NULL,
	"differences" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "room_checks_organization_id_idempotency_key_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "room_checks_property_id_id_unique" UNIQUE("property_id","id"),
	CONSTRAINT "room_checks_slot" CHECK ("room_checks"."slot" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
	CONSTRAINT "room_checks_counts" CHECK ("room_checks"."room_count" > 0 and "room_checks"."differences" between 0 and "room_checks"."room_count")
);
--> statement-breakpoint
CREATE TABLE "room_discrepancies" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"room_check_id" uuid NOT NULL,
	"room_id" uuid NOT NULL,
	"kind" "room_discrepancy_kind" NOT NULL,
	"status" "room_discrepancy_status" DEFAULT 'open' NOT NULL,
	"stay_id" uuid,
	"room_number" text NOT NULL,
	"room_type_name" text NOT NULL,
	"slot" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"checked_by_member_id" uuid NOT NULL,
	"checked_by_name" text NOT NULL,
	"business_date" date NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by_member_id" uuid,
	"resolved_by_name" text,
	"resolution" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "room_discrepancies_check_room_unique" UNIQUE("room_check_id","room_id"),
	CONSTRAINT "room_discrepancies_resolved" CHECK (("room_discrepancies"."status" = 'resolved') = ("room_discrepancies"."resolved_at" is not null and "room_discrepancies"."resolved_by_member_id" is not null and "room_discrepancies"."resolved_by_name" is not null and "room_discrepancies"."resolution" is not null)),
	CONSTRAINT "room_discrepancies_resolution" CHECK ("room_discrepancies"."resolution" is null or char_length("room_discrepancies"."resolution") between 3 and 200),
	CONSTRAINT "room_discrepancies_stay" CHECK ("room_discrepancies"."kind" = 'sleeper' or "room_discrepancies"."stay_id" is null)
);
--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "room_check_times" text[] DEFAULT '{10:00,16:00,22:00}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "room_checks" ADD CONSTRAINT "room_checks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_checks" ADD CONSTRAINT "room_checks_by_member_id_members_id_fk" FOREIGN KEY ("by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_checks" ADD CONSTRAINT "room_checks_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_checks" ADD CONSTRAINT "room_checks_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_discrepancies" ADD CONSTRAINT "room_discrepancies_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_discrepancies" ADD CONSTRAINT "room_discrepancies_checked_by_member_id_members_id_fk" FOREIGN KEY ("checked_by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_discrepancies" ADD CONSTRAINT "room_discrepancies_resolved_by_member_id_members_id_fk" FOREIGN KEY ("resolved_by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_discrepancies" ADD CONSTRAINT "room_discrepancies_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_discrepancies" ADD CONSTRAINT "room_discrepancies_check_fk" FOREIGN KEY ("property_id","room_check_id") REFERENCES "public"."room_checks"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_discrepancies" ADD CONSTRAINT "room_discrepancies_room_fk" FOREIGN KEY ("property_id","room_id") REFERENCES "public"."rooms"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_discrepancies" ADD CONSTRAINT "room_discrepancies_stay_fk" FOREIGN KEY ("property_id","stay_id") REFERENCES "public"."stays"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "room_checks_organization_id_index" ON "room_checks" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "room_checks_organization_id_property_id_check_date_slot_index" ON "room_checks" USING btree ("organization_id","property_id","check_date","slot");--> statement-breakpoint
CREATE INDEX "room_discrepancies_organization_id_index" ON "room_discrepancies" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "room_discrepancies_organization_id_property_id_status_index" ON "room_discrepancies" USING btree ("organization_id","property_id","status");--> statement-breakpoint
CREATE INDEX "room_discrepancies_room_id_index" ON "room_discrepancies" USING btree ("room_id");--> statement-breakpoint
ALTER TABLE "properties" ADD CONSTRAINT "properties_room_check_times" CHECK (cardinality("properties"."room_check_times") between 1 and 6);