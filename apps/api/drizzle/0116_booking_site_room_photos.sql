ALTER TABLE "booking_site_room_types" ADD COLUMN "photos" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
UPDATE "booking_site_room_types" SET "photos" = ARRAY["photo"] WHERE "photo" IS NOT NULL;
