CREATE TYPE "public"."work_order_area" AS ENUM('room', 'public', 'kitchen', 'plant');--> statement-breakpoint
CREATE TYPE "public"."work_order_category" AS ENUM('ac', 'plumbing', 'electrical', 'tv_internet', 'door_lock', 'furniture', 'other');--> statement-breakpoint
CREATE TYPE "public"."work_order_priority" AS ENUM('normal', 'urgent');--> statement-breakpoint
CREATE TYPE "public"."work_order_status" AS ENUM('open', 'assigned', 'in_progress', 'resolved', 'closed');--> statement-breakpoint
CREATE TABLE "work_order_counters" (
	"property_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"next_number" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_orders" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"status" "work_order_status" DEFAULT 'open' NOT NULL,
	"priority" "work_order_priority" DEFAULT 'normal' NOT NULL,
	"area" "work_order_area" NOT NULL,
	"room_id" uuid,
	"location" text,
	"category" "work_order_category" NOT NULL,
	"title" text NOT NULL,
	"reported_by_member_id" uuid NOT NULL,
	"reported_by_name" text NOT NULL,
	"reported_at" timestamp with time zone NOT NULL,
	"reported_business_date" date NOT NULL,
	"device_id" uuid,
	"idempotency_key" uuid NOT NULL,
	"assignee_member_id" uuid,
	"assignee_name" text,
	"assigned_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"resolved_business_date" date,
	"resolved_by_member_id" uuid,
	"resolved_by_name" text,
	"resolution_note" text,
	"cost" numeric(14, 2),
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"closed_at" timestamp with time zone,
	"photo_key" text,
	"photo_content_type" text,
	"photo_bytes" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_orders_property_id_id_unique" UNIQUE("property_id","id"),
	CONSTRAINT "work_orders_property_number_unique" UNIQUE("property_id","number"),
	CONSTRAINT "work_orders_organization_id_idempotency_key_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "work_orders_number" CHECK ("work_orders"."number" > 0),
	CONSTRAINT "work_orders_target" CHECK (("work_orders"."area" = 'room' and "work_orders"."room_id" is not null and "work_orders"."location" is null) or ("work_orders"."area" <> 'room' and "work_orders"."room_id" is null and char_length("work_orders"."location") between 2 and 60)),
	CONSTRAINT "work_orders_title" CHECK (char_length("work_orders"."title") between 2 and 120),
	CONSTRAINT "work_orders_note" CHECK ("work_orders"."resolution_note" is null or char_length("work_orders"."resolution_note") between 2 and 300),
	CONSTRAINT "work_orders_cost" CHECK ("work_orders"."cost" is null or "work_orders"."cost" >= 0),
	CONSTRAINT "work_orders_assignee" CHECK ("work_orders"."status" not in ('assigned', 'in_progress') or "work_orders"."assignee_member_id" is not null)
);
--> statement-breakpoint
ALTER TABLE "room_out_of_order" ADD COLUMN "work_order_id" uuid;--> statement-breakpoint
ALTER TABLE "work_order_counters" ADD CONSTRAINT "work_order_counters_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order_counters" ADD CONSTRAINT "work_order_counters_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_reported_by_member_id_members_id_fk" FOREIGN KEY ("reported_by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_assignee_member_id_members_id_fk" FOREIGN KEY ("assignee_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_resolved_by_member_id_members_id_fk" FOREIGN KEY ("resolved_by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_room_fk" FOREIGN KEY ("property_id","room_id") REFERENCES "public"."rooms"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "work_orders_organization_id_index" ON "work_orders" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "work_orders_organization_id_property_id_status_index" ON "work_orders" USING btree ("organization_id","property_id","status");--> statement-breakpoint
CREATE INDEX "work_orders_room_id_index" ON "work_orders" USING btree ("room_id");--> statement-breakpoint
ALTER TABLE "room_out_of_order" ADD CONSTRAINT "room_out_of_order_work_order_fk" FOREIGN KEY ("property_id","work_order_id") REFERENCES "public"."work_orders"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "room_out_of_order_work_order_id_index" ON "room_out_of_order" USING btree ("work_order_id");