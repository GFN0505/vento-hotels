ALTER TYPE "public"."folio_letter" ADD VALUE 'M';--> statement-breakpoint
ALTER TYPE "public"."reservation_change_kind" ADD VALUE 'name' BEFORE 'check_in';--> statement-breakpoint
ALTER TABLE "folios" DROP CONSTRAINT "folios_company_b";--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "group_name" text;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "master_folio" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "stays" ADD COLUMN "name_to_come" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "folios" ADD CONSTRAINT "folios_company_b" CHECK ("folios"."corporate_account_id" is null or "folios"."letter" <> 'A');--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_group_name" CHECK ("reservations"."group_name" is null or char_length("reservations"."group_name") between 2 and 60);--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_master_folio" CHECK (not "reservations"."master_folio" or "reservations"."group_name" is not null);