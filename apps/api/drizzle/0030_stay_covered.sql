ALTER TYPE "public"."approval_kind" ADD VALUE 'pay_later';--> statement-breakpoint
ALTER TABLE "stays" ADD COLUMN "cover" jsonb;