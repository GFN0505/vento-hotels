CREATE TABLE "guest_message_early_statuses" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"channel" "guest_message_channel" NOT NULL,
	"provider_message_id" text NOT NULL,
	"status" "guest_message_status" NOT NULL,
	"reason" text,
	"at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "guest_messages" ADD COLUMN "sending_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "guest_messages" ADD COLUMN "resends" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "guest_messages" ADD COLUMN "sender" text;--> statement-breakpoint
ALTER TABLE "guest_messages" ADD COLUMN "recipient_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX "guest_message_early_statuses_unique" ON "guest_message_early_statuses" USING btree ("channel","provider_message_id","status");--> statement-breakpoint
CREATE INDEX "guest_message_early_statuses_created_at_index" ON "guest_message_early_statuses" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "guest_messages_recipient_hash_index" ON "guest_messages" USING btree ("recipient_hash") WHERE "guest_messages"."recipient_hash" is not null;