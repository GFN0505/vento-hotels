CREATE TYPE "public"."lost_item_disposal" AS ENUM('disposed', 'destroyed');--> statement-breakpoint
CREATE TYPE "public"."lost_item_status" AS ENUM('stored', 'returned', 'disposed');--> statement-breakpoint
CREATE TABLE "lost_item_counters" (
	"property_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"next_number" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lost_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"status" "lost_item_status" DEFAULT 'stored' NOT NULL,
	"description" text NOT NULL,
	"room_id" uuid,
	"place" text,
	"storage" text NOT NULL,
	"id_documents" boolean DEFAULT false NOT NULL,
	"stay_id" uuid,
	"found_by_member_id" uuid NOT NULL,
	"found_by_name" text NOT NULL,
	"found_at" timestamp with time zone NOT NULL,
	"found_business_date" date NOT NULL,
	"kept_until" date NOT NULL,
	"device_id" uuid,
	"idempotency_key" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"photo_key" text,
	"photo_content_type" text,
	"photo_bytes" integer,
	"photo_deleted_at" timestamp with time zone,
	"contacted_at" timestamp with time zone,
	"contacted_by_name" text,
	"contact_note" text,
	"closed_at" timestamp with time zone,
	"closed_business_date" date,
	"closed_by_member_id" uuid,
	"closed_by_name" text,
	"returned_to" text,
	"disposal" "lost_item_disposal",
	"close_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lost_items_property_number_unique" UNIQUE("property_id","number"),
	CONSTRAINT "lost_items_organization_id_idempotency_key_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "lost_items_number" CHECK ("lost_items"."number" > 0),
	CONSTRAINT "lost_items_where" CHECK (("lost_items"."room_id" is not null and "lost_items"."place" is null) or ("lost_items"."room_id" is null and char_length("lost_items"."place") between 2 and 60)),
	CONSTRAINT "lost_items_description" CHECK (char_length("lost_items"."description") between 2 and 80),
	CONSTRAINT "lost_items_storage" CHECK (char_length("lost_items"."storage") between 2 and 60),
	CONSTRAINT "lost_items_closed" CHECK (("lost_items"."status" = 'stored' and "lost_items"."closed_at" is null and "lost_items"."disposal" is null and "lost_items"."returned_to" is null) or ("lost_items"."status" = 'returned' and "lost_items"."closed_at" is not null and "lost_items"."returned_to" is not null and "lost_items"."disposal" is null) or ("lost_items"."status" = 'disposed' and "lost_items"."closed_at" is not null and "lost_items"."disposal" is not null and "lost_items"."returned_to" is null)),
	CONSTRAINT "lost_items_id_documents" CHECK (not "lost_items"."id_documents" or "lost_items"."disposal" is null or "lost_items"."disposal" = 'destroyed')
);
--> statement-breakpoint
ALTER TABLE "group_settings" ADD COLUMN "lost_item_retention_days" integer DEFAULT 90 NOT NULL;--> statement-breakpoint
ALTER TABLE "lost_item_counters" ADD CONSTRAINT "lost_item_counters_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lost_item_counters" ADD CONSTRAINT "lost_item_counters_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lost_items" ADD CONSTRAINT "lost_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lost_items" ADD CONSTRAINT "lost_items_found_by_member_id_members_id_fk" FOREIGN KEY ("found_by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lost_items" ADD CONSTRAINT "lost_items_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lost_items" ADD CONSTRAINT "lost_items_closed_by_member_id_members_id_fk" FOREIGN KEY ("closed_by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lost_items" ADD CONSTRAINT "lost_items_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lost_items" ADD CONSTRAINT "lost_items_room_fk" FOREIGN KEY ("property_id","room_id") REFERENCES "public"."rooms"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lost_items" ADD CONSTRAINT "lost_items_stay_fk" FOREIGN KEY ("property_id","stay_id") REFERENCES "public"."stays"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lost_item_counters_organization_id_index" ON "lost_item_counters" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "lost_items_organization_id_index" ON "lost_items" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "lost_items_organization_id_property_id_status_index" ON "lost_items" USING btree ("organization_id","property_id","status");--> statement-breakpoint
CREATE INDEX "lost_items_room_id_index" ON "lost_items" USING btree ("room_id");--> statement-breakpoint
CREATE INDEX "lost_items_stay_id_index" ON "lost_items" USING btree ("stay_id");--> statement-breakpoint
CREATE INDEX "lost_items_property_id_found_business_date_room_id_index" ON "lost_items" USING btree ("property_id","found_business_date","room_id");--> statement-breakpoint
ALTER TABLE "group_settings" ADD CONSTRAINT "group_settings_lost_item_retention_days" CHECK ("group_settings"."lost_item_retention_days" between 30 and 365);