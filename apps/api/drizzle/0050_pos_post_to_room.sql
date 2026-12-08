ALTER TABLE "pos_check_commands" DROP CONSTRAINT "pos_check_commands_kind";--> statement-breakpoint
ALTER TABLE "pos_checks" DROP CONSTRAINT "pos_checks_status";--> statement-breakpoint
ALTER TABLE "pos_checks" ADD COLUMN "posted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pos_checks" ADD COLUMN "posted_stay_id" uuid;--> statement-breakpoint
ALTER TABLE "pos_checks" ADD COLUMN "posted_folio_id" uuid;--> statement-breakpoint
ALTER TABLE "pos_checks" ADD COLUMN "posted_room_number" text;--> statement-breakpoint
ALTER TABLE "pos_checks" ADD COLUMN "posted_guest_name" text;--> statement-breakpoint
ALTER TABLE "stays" ADD COLUMN "room_charges_allowed" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "stays" ADD COLUMN "room_charges_reason" text;--> statement-breakpoint
ALTER TABLE "pos_check_commands" ADD CONSTRAINT "pos_check_commands_kind" CHECK ("pos_check_commands"."kind" in ('bill', 'split', 'merge', 'post'));--> statement-breakpoint
ALTER TABLE "pos_checks" ADD CONSTRAINT "pos_checks_status" CHECK ("pos_checks"."status" in ('open', 'billed', 'paid', 'merged', 'posted_to_room'));