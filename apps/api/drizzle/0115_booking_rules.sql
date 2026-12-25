CREATE TYPE "public"."site_release_status" AS ENUM('holding', 'kept', 'released', 'ended');--> statement-breakpoint
ALTER TYPE "public"."guest_message_kind" ADD VALUE 'arrival_check';--> statement-breakpoint
ALTER TYPE "public"."guest_message_kind" ADD VALUE 'room_released';--> statement-breakpoint
ALTER TABLE "folio_postings" DROP CONSTRAINT "folio_postings_person";--> statement-breakpoint
ALTER TABLE "booking_sites" ADD COLUMN "free_reserve" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "booking_sites" ADD COLUMN "release_at" time DEFAULT '18:00' NOT NULL;--> statement-breakpoint
ALTER TABLE "booking_sites" ADD COLUMN "guarantee_free_hours" integer DEFAULT 48 NOT NULL;--> statement-breakpoint
ALTER TABLE "booking_sites" ADD COLUMN "guarantee_dates" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "site_bookings" ADD COLUMN "release_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "site_bookings" ADD COLUMN "release_status" "site_release_status";--> statement-breakpoint
CREATE INDEX "site_bookings_holding_index" ON "site_bookings" USING btree ("release_at") WHERE "site_bookings"."release_status" = 'holding';--> statement-breakpoint
ALTER TABLE "booking_sites" ADD CONSTRAINT "booking_sites_guarantee_free_hours" CHECK ("booking_sites"."guarantee_free_hours" between 0 and 720);--> statement-breakpoint
ALTER TABLE "site_bookings" ADD CONSTRAINT "site_bookings_release" CHECK (("site_bookings"."release_at" is null) = ("site_bookings"."release_status" is null));--> statement-breakpoint
ALTER TABLE "folio_postings" ADD CONSTRAINT "folio_postings_person" CHECK ("folio_postings"."by_member_id" is not null or ("folio_postings"."source" = 'payment' and "folio_postings"."payment_id" is not null) or ("folio_postings"."source" = 'penalty' and "folio_postings"."penalty_id" is not null));