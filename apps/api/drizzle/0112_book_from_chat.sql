ALTER TABLE "quick_replies" ADD COLUMN "purpose" text;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD COLUMN "conversation_id" uuid;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "quick_replies_one_details_list" ON "quick_replies" USING btree ("property_id") WHERE "quick_replies"."purpose" = 'details_list';--> statement-breakpoint
CREATE INDEX "payment_requests_conversation_id_index" ON "payment_requests" USING btree ("conversation_id");--> statement-breakpoint
ALTER TABLE "quick_replies" ADD CONSTRAINT "quick_replies_purpose" CHECK ("quick_replies"."purpose" is null or "quick_replies"."purpose" = 'details_list');