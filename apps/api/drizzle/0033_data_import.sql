ALTER TYPE "public"."payment_take_method" ADD VALUE 'brought_forward';--> statement-breakpoint
ALTER TYPE "public"."import_kind" ADD VALUE 'rooms';--> statement-breakpoint
ALTER TYPE "public"."import_kind" ADD VALUE 'guests';--> statement-breakpoint
ALTER TYPE "public"."import_kind" ADD VALUE 'companies';--> statement-breakpoint
ALTER TYPE "public"."import_kind" ADD VALUE 'reservations';--> statement-breakpoint
ALTER TYPE "public"."import_kind" ADD VALUE 'opening_balances';--> statement-breakpoint
ALTER TYPE "public"."import_row_status" ADD VALUE 'conflict';--> statement-breakpoint
ALTER TYPE "public"."reservation_source" ADD VALUE 'imported';--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT "payments_shift";--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "import_job_id" uuid;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "received_on" date;--> statement-breakpoint
ALTER TABLE "import_rows" ADD COLUMN "created" jsonb;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "source_reference" text;--> statement-breakpoint
CREATE UNIQUE INDEX "reservations_source_reference_unique" ON "reservations" USING btree ("property_id","source_reference") WHERE "reservations"."source_reference" is not null;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_brought_forward" CHECK ("payments"."method"::text <> 'brought_forward' or ("payments"."import_job_id" is not null and "payments"."currency" = 'NGN' and "payments"."shift_id" is null and "payments"."reference" is not null));--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_shift" CHECK ("payments"."shift_id" is not null or ("payments"."method" = 'bank_transfer' and "payments"."direction" = 'out') or "payments"."method"::text in ('city_ledger', 'brought_forward'));