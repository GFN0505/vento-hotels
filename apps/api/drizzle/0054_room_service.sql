ALTER TABLE "pos_outlets" DROP CONSTRAINT "pos_outlets_kind";--> statement-breakpoint
ALTER TABLE "pos_checks" ALTER COLUMN "table_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "pos_checks" ADD COLUMN "room_id" uuid;--> statement-breakpoint
ALTER TABLE "pos_checks" ADD COLUMN "room_stay_id" uuid;--> statement-breakpoint
ALTER TABLE "pos_checks" ADD COLUMN "room_number" text;--> statement-breakpoint
ALTER TABLE "pos_checks" ADD COLUMN "room_guest_name" text;--> statement-breakpoint
ALTER TABLE "pos_checks" ADD CONSTRAINT "pos_checks_room_fk" FOREIGN KEY ("property_id","room_id") REFERENCES "public"."rooms"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pos_checks_room_id_index" ON "pos_checks" USING btree ("room_id");--> statement-breakpoint
CREATE INDEX "pos_checks_room_stay_id_index" ON "pos_checks" USING btree ("room_stay_id");--> statement-breakpoint
ALTER TABLE "pos_checks" ADD CONSTRAINT "pos_checks_place" CHECK (("pos_checks"."table_id" is null) <> ("pos_checks"."room_id" is null)
        and ("pos_checks"."room_id" is null) = ("pos_checks"."room_stay_id" is null)
        and ("pos_checks"."room_id" is null) = ("pos_checks"."room_number" is null)
        and ("pos_checks"."room_id" is null) = ("pos_checks"."room_guest_name" is null));--> statement-breakpoint
ALTER TABLE "pos_outlets" ADD CONSTRAINT "pos_outlets_kind" CHECK ("pos_outlets"."kind" in ('restaurant', 'bar', 'room_service'));