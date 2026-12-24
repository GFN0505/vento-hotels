ALTER TYPE "public"."assistant_handover_reason" ADD VALUE IF NOT EXISTS 'no_reply';--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD COLUMN "hand_over_after_minutes" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD CONSTRAINT "assistant_settings_hand_over" CHECK ("assistant_settings"."hand_over_after_minutes" between 1 and 120);