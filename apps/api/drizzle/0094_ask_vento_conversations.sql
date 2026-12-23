-- Each question asked before follow-ups is a conversation of its own.
ALTER TABLE "ask_vento_questions" ADD COLUMN "conversation_id" uuid;--> statement-breakpoint
UPDATE "ask_vento_questions" SET "conversation_id" = "id";--> statement-breakpoint
ALTER TABLE "ask_vento_questions" ALTER COLUMN "conversation_id" SET NOT NULL;--> statement-breakpoint
CREATE INDEX "ask_vento_questions_conversation_index" ON "ask_vento_questions" USING btree ("organization_id","member_id","conversation_id","created_at");
