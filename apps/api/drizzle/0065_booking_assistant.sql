CREATE TYPE "public"."assistant_outcome" AS ENUM('answered', 'handed_over', 'blocked_price', 'error');--> statement-breakpoint
CREATE TYPE "public"."assistant_handover_reason" AS ENUM('discount', 'complaint', 'group', 'unsure', 'asked_for_person', 'payment', 'other', 'not_text', 'price_check', 'error');--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'assistant_cap_reached';--> statement-breakpoint
CREATE TABLE "assistant_settings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"on" boolean DEFAULT false NOT NULL,
	"what_to_know" text DEFAULT '' NOT NULL,
	"daily_cap" integer DEFAULT 300 NOT NULL,
	"updated_by_member_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_settings_text" CHECK (char_length("assistant_settings"."what_to_know") <= 4000),
	CONSTRAINT "assistant_settings_cap" CHECK ("assistant_settings"."daily_cap" between 1 and 5000)
);
--> statement-breakpoint
CREATE TABLE "assistant_turns" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"inbound_message_id" uuid NOT NULL,
	"reply_message_id" uuid,
	"business_date" date NOT NULL,
	"outcome" "assistant_outcome" NOT NULL,
	"reasons" "assistant_handover_reason"[] DEFAULT '{}' NOT NULL,
	"tools" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"model" text NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"latency_ms" integer DEFAULT 0 NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD COLUMN "by_assistant" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "assistant_handed_over_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "assistant_reasons" "assistant_handover_reason"[];--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "site_ref" text;--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD CONSTRAINT "assistant_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD CONSTRAINT "assistant_settings_updated_by_member_id_members_id_fk" FOREIGN KEY ("updated_by_member_id") REFERENCES "public"."members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD CONSTRAINT "assistant_settings_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD CONSTRAINT "assistant_turns_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD CONSTRAINT "assistant_turns_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD CONSTRAINT "assistant_turns_inbound_message_id_conversation_messages_id_fk" FOREIGN KEY ("inbound_message_id") REFERENCES "public"."conversation_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD CONSTRAINT "assistant_turns_reply_message_id_conversation_messages_id_fk" FOREIGN KEY ("reply_message_id") REFERENCES "public"."conversation_messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_turns" ADD CONSTRAINT "assistant_turns_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "assistant_settings_property_unique" ON "assistant_settings" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "assistant_settings_organization_id_index" ON "assistant_settings" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "assistant_settings_updated_by_member_id_index" ON "assistant_settings" USING btree ("updated_by_member_id");--> statement-breakpoint
CREATE UNIQUE INDEX "assistant_turns_inbound_unique" ON "assistant_turns" USING btree ("inbound_message_id");--> statement-breakpoint
CREATE INDEX "assistant_turns_recent_index" ON "assistant_turns" USING btree ("organization_id","property_id","created_at");--> statement-breakpoint
CREATE INDEX "assistant_turns_cap_index" ON "assistant_turns" USING btree ("property_id","business_date");--> statement-breakpoint
CREATE INDEX "assistant_turns_conversation_id_index" ON "assistant_turns" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "assistant_turns_reply_message_id_index" ON "assistant_turns" USING btree ("reply_message_id");--> statement-breakpoint
CREATE UNIQUE INDEX "conversations_site_ref_unique" ON "conversations" USING btree ("site_ref") WHERE "conversations"."site_ref" is not null;