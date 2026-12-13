ALTER TYPE "public"."conversation_channel" ADD VALUE 'instagram';--> statement-breakpoint
ALTER TYPE "public"."reservation_source" ADD VALUE 'instagram' BEFORE 'booking_engine';--> statement-breakpoint
DROP INDEX "conversation_messages_provider_id_unique";--> statement-breakpoint
DROP INDEX "deleted_chat_messages_unique";--> statement-breakpoint
ALTER TABLE "conversations" ALTER COLUMN "guest_phone" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "guest_message_settings" ADD COLUMN "instagram_status" "whatsapp_connection_status" DEFAULT 'not_set_up' NOT NULL;--> statement-breakpoint
ALTER TABLE "guest_message_settings" ADD COLUMN "instagram_demo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "guest_message_settings" ADD COLUMN "instagram_account_id" text;--> statement-breakpoint
ALTER TABLE "guest_message_settings" ADD COLUMN "instagram_token_sealed" text;--> statement-breakpoint
ALTER TABLE "guest_message_settings" ADD COLUMN "instagram_token_last4" text;--> statement-breakpoint
ALTER TABLE "guest_message_settings" ADD COLUMN "instagram_username" text;--> statement-breakpoint
ALTER TABLE "guest_message_settings" ADD COLUMN "instagram_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "guest_message_settings" ADD COLUMN "instagram_problem" text;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD COLUMN "channel" "conversation_channel" DEFAULT 'whatsapp' NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "instagram_id" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "instagram_name" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "instagram_username" text;--> statement-breakpoint
ALTER TABLE "deleted_chat_messages" ADD COLUMN "channel" "conversation_channel" DEFAULT 'whatsapp' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "guest_message_settings_instagram_account_unique" ON "guest_message_settings" USING btree ("instagram_account_id") WHERE "guest_message_settings"."instagram_account_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "conversations_hotel_instagram_unique" ON "conversations" USING btree ("property_id","channel","instagram_id") WHERE "conversations"."instagram_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_messages_provider_id_unique" ON "conversation_messages" USING btree ("property_id","channel","provider_message_id") WHERE "conversation_messages"."provider_message_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "deleted_chat_messages_unique" ON "deleted_chat_messages" USING btree ("property_id","channel","provider_message_id");--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_channel_key" CHECK (("conversations"."channel"::text = 'whatsapp' and "conversations"."guest_phone" is not null and "conversations"."instagram_id" is null) or ("conversations"."channel"::text = 'instagram' and "conversations"."instagram_id" is not null and "conversations"."guest_phone" is null));