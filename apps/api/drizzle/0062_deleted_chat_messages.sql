CREATE TABLE "deleted_chat_messages" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"provider_message_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "deleted_chat_messages" ADD CONSTRAINT "deleted_chat_messages_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deleted_chat_messages" ADD CONSTRAINT "deleted_chat_messages_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "deleted_chat_messages_unique" ON "deleted_chat_messages" USING btree ("property_id","provider_message_id");--> statement-breakpoint
CREATE INDEX "deleted_chat_messages_created_at_index" ON "deleted_chat_messages" USING btree ("created_at");