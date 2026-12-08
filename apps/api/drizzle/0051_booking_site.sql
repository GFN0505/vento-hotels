ALTER TYPE "public"."notification_kind" ADD VALUE 'site_booking_received';--> statement-breakpoint
CREATE TABLE "booking_site_photos" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"name" text NOT NULL,
	"storage_key" text NOT NULL,
	"content_type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "booking_site_room_types" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"room_type_id" uuid NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"photo" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_site_room_types_description" CHECK (char_length("booking_site_room_types"."description") <= 160)
);
--> statement-breakpoint
CREATE TABLE "booking_sites" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"on" boolean DEFAULT false NOT NULL,
	"slug" text NOT NULL,
	"cancellation_text" text DEFAULT '' NOT NULL,
	"phone" text,
	"whatsapp" text,
	"cover_photo" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_sites_slug" CHECK ("booking_sites"."slug" ~ '^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$'),
	CONSTRAINT "booking_sites_cancellation" CHECK (char_length("booking_sites"."cancellation_text") <= 300)
);
--> statement-breakpoint
CREATE TABLE "site_bookings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"reservation_id" uuid NOT NULL,
	"manage_token" text NOT NULL,
	"client_ip_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_bookings_token" CHECK ("site_bookings"."manage_token" ~ '^[A-Za-z0-9_-]{16}$')
);
--> statement-breakpoint
ALTER TABLE "reservation_changes" ALTER COLUMN "by_member_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "reservations" ALTER COLUMN "booked_by_member_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "rate_plans" ADD COLUMN "on_booking_site" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "booking_site_photos" ADD CONSTRAINT "booking_site_photos_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_site_photos" ADD CONSTRAINT "booking_site_photos_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_site_room_types" ADD CONSTRAINT "booking_site_room_types_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_site_room_types" ADD CONSTRAINT "booking_site_room_types_room_type_id_room_types_id_fk" FOREIGN KEY ("room_type_id") REFERENCES "public"."room_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_site_room_types" ADD CONSTRAINT "booking_site_room_types_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_sites" ADD CONSTRAINT "booking_sites_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_sites" ADD CONSTRAINT "booking_sites_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_bookings" ADD CONSTRAINT "site_bookings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_bookings" ADD CONSTRAINT "site_bookings_reservation_id_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_bookings" ADD CONSTRAINT "site_bookings_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "booking_site_photos_name_unique" ON "booking_site_photos" USING btree ("name");--> statement-breakpoint
CREATE INDEX "booking_site_photos_organization_id_index" ON "booking_site_photos" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "booking_site_room_types_room_type_unique" ON "booking_site_room_types" USING btree ("room_type_id");--> statement-breakpoint
CREATE INDEX "booking_site_room_types_organization_id_index" ON "booking_site_room_types" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "booking_sites_property_unique" ON "booking_sites" USING btree ("property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "booking_sites_slug_unique" ON "booking_sites" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "booking_sites_organization_id_index" ON "booking_sites" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "site_bookings_reservation_unique" ON "site_bookings" USING btree ("reservation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "site_bookings_manage_token_unique" ON "site_bookings" USING btree ("manage_token");--> statement-breakpoint
CREATE INDEX "site_bookings_organization_id_index" ON "site_bookings" USING btree ("organization_id");