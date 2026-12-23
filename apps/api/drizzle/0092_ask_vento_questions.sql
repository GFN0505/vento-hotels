CREATE TYPE "public"."ask_vento_outcome" AS ENUM('answered', 'cant_answer', 'refused', 'timeout', 'error');--> statement-breakpoint
CREATE TABLE "ask_vento_questions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"property_id" uuid,
	"question" text NOT NULL,
	"answer" text NOT NULL,
	"links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tools" text[] DEFAULT '{}' NOT NULL,
	"model" text NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"outcome" "ask_vento_outcome" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ask_vento_questions_question" CHECK (char_length("ask_vento_questions"."question") between 1 and 300)
);
--> statement-breakpoint
ALTER TABLE "group_settings" ADD COLUMN "ask_vento_daily_questions" integer DEFAULT 40 NOT NULL;--> statement-breakpoint
ALTER TABLE "ask_vento_questions" ADD CONSTRAINT "ask_vento_questions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ask_vento_questions" ADD CONSTRAINT "ask_vento_questions_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ask_vento_questions" ADD CONSTRAINT "ask_vento_questions_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ask_vento_questions_member_index" ON "ask_vento_questions" USING btree ("organization_id","member_id","created_at");--> statement-breakpoint
CREATE INDEX "ask_vento_questions_member_id_index" ON "ask_vento_questions" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "ask_vento_questions_property_id_index" ON "ask_vento_questions" USING btree ("property_id");--> statement-breakpoint
ALTER TABLE "group_settings" ADD CONSTRAINT "group_settings_ask_vento_daily_questions" CHECK ("group_settings"."ask_vento_daily_questions" between 1 and 500);