CREATE TYPE "public"."chat_direction" AS ENUM('in', 'out', 'system');--> statement-breakpoint
CREATE TYPE "public"."chat_message_kind" AS ENUM('text', 'template', 'media', 'system');--> statement-breakpoint
CREATE TYPE "public"."chat_message_status" AS ENUM('received', 'sending', 'sent', 'delivered', 'read', 'failed');--> statement-breakpoint
CREATE TYPE "public"."conversation_channel" AS ENUM('whatsapp');--> statement-breakpoint
CREATE TABLE "conversation_messages" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"direction" "chat_direction" NOT NULL,
	"kind" "chat_message_kind" NOT NULL,
	"body" text NOT NULL,
	"status" "chat_message_status" NOT NULL,
	"reason" text,
	"provider_message_id" text,
	"idempotency_key" uuid,
	"sent_by_member_id" uuid,
	"sent_by_name" text,
	"reservation_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"read_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_messages_body" CHECK (char_length("conversation_messages"."body") <= 4096)
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"channel" "conversation_channel" DEFAULT 'whatsapp' NOT NULL,
	"guest_phone" text NOT NULL,
	"whatsapp_name" text,
	"guest_id" uuid,
	"handler_member_id" uuid,
	"last_message_at" timestamp with time zone NOT NULL,
	"last_inbound_at" timestamp with time zone,
	"last_preview" text DEFAULT '' NOT NULL,
	"last_direction" "chat_direction" DEFAULT 'in' NOT NULL,
	"unread" integer DEFAULT 0 NOT NULL,
	"last_opened_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversations_phone_e164" CHECK ("conversations"."guest_phone" ~ '^\+[1-9][0-9]{7,14}$'),
	CONSTRAINT "conversations_unread" CHECK ("conversations"."unread" >= 0)
);
--> statement-breakpoint
CREATE TABLE "quick_replies" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"title" text NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quick_replies_lengths" CHECK (char_length("quick_replies"."title") between 1 and 60 and char_length("quick_replies"."text") between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "guest_message_settings" ADD COLUMN "whatsapp_follow_up_template" text DEFAULT 'vento_follow_up' NOT NULL;--> statement-breakpoint
ALTER TABLE "guest_message_settings" ADD COLUMN "whatsapp_follow_up_language" text DEFAULT 'en' NOT NULL;--> statement-breakpoint
ALTER TABLE "guest_message_settings" ADD COLUMN "whatsapp_follow_up_status" "whatsapp_template_status" DEFAULT 'not_set_up' NOT NULL;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_sent_by_member_id_members_id_fk" FOREIGN KEY ("sent_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_reservation_id_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_handler_member_id_members_id_fk" FOREIGN KEY ("handler_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_guest_fk" FOREIGN KEY ("organization_id","guest_id") REFERENCES "public"."guests"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quick_replies" ADD CONSTRAINT "quick_replies_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quick_replies" ADD CONSTRAINT "quick_replies_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_messages_provider_id_unique" ON "conversation_messages" USING btree ("property_id","provider_message_id") WHERE "conversation_messages"."provider_message_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_messages_key_unique" ON "conversation_messages" USING btree ("organization_id","idempotency_key") WHERE "conversation_messages"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "conversation_messages_provider_lookup" ON "conversation_messages" USING btree ("provider_message_id");--> statement-breakpoint
CREATE INDEX "conversation_messages_conversation_id_at_index" ON "conversation_messages" USING btree ("conversation_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "conversations_hotel_phone_unique" ON "conversations" USING btree ("property_id","channel","guest_phone");--> statement-breakpoint
CREATE INDEX "conversations_list_index" ON "conversations" USING btree ("organization_id","property_id","last_message_at");--> statement-breakpoint
CREATE INDEX "conversations_handler_member_id_index" ON "conversations" USING btree ("handler_member_id");--> statement-breakpoint
CREATE INDEX "conversations_retention_index" ON "conversations" USING btree ("last_message_at");--> statement-breakpoint
CREATE INDEX "quick_replies_organization_id_property_id_index" ON "quick_replies" USING btree ("organization_id","property_id");