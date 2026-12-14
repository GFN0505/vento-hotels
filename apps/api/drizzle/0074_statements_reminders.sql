CREATE TYPE "public"."city_ledger_message_kind" AS ENUM('statement', 'before_due', 'due', 'past_7', 'past_30');--> statement-breakpoint
CREATE TYPE "public"."city_ledger_message_status" AS ENUM('queued', 'sent', 'delivered', 'failed');--> statement-breakpoint
CREATE TABLE "city_ledger_messages" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"kind" "city_ledger_message_kind" NOT NULL,
	"invoice_id" uuid,
	"period_from" date,
	"period_to" date,
	"recipient" text NOT NULL,
	"subject" text NOT NULL,
	"sent_by_member_id" uuid,
	"sent_by_name" text,
	"status" "city_ledger_message_status" DEFAULT 'queued' NOT NULL,
	"provider_message_id" text,
	"reason" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "city_ledger_messages_target" CHECK (("city_ledger_messages"."kind" = 'statement') = ("city_ledger_messages"."invoice_id" is null and "city_ledger_messages"."period_from" is not null and "city_ledger_messages"."period_to" is not null)),
	CONSTRAINT "city_ledger_messages_sender" CHECK (("city_ledger_messages"."sent_by_member_id" is null) = ("city_ledger_messages"."sent_by_name" is null))
);
--> statement-breakpoint
ALTER TABLE "corporate_accounts" ADD COLUMN "reminders_on" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "entities" ADD COLUMN "reminders_on" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "city_ledger_messages" ADD CONSTRAINT "city_ledger_messages_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_messages" ADD CONSTRAINT "city_ledger_messages_sent_by_member_id_members_id_fk" FOREIGN KEY ("sent_by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_messages" ADD CONSTRAINT "city_ledger_messages_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_messages" ADD CONSTRAINT "city_ledger_messages_account_fk" FOREIGN KEY ("organization_id","account_id") REFERENCES "public"."corporate_accounts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_messages" ADD CONSTRAINT "city_ledger_messages_invoice_fk" FOREIGN KEY ("organization_id","invoice_id") REFERENCES "public"."city_ledger_invoices"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "city_ledger_messages_organization_id_index" ON "city_ledger_messages" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "city_ledger_messages_organization_id_account_id_created_at_index" ON "city_ledger_messages" USING btree ("organization_id","account_id","created_at");--> statement-breakpoint
CREATE INDEX "city_ledger_messages_invoice_id_index" ON "city_ledger_messages" USING btree ("invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "city_ledger_messages_provider_unique" ON "city_ledger_messages" USING btree ("provider_message_id") WHERE "city_ledger_messages"."provider_message_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "city_ledger_messages_reminder_unique" ON "city_ledger_messages" USING btree ("invoice_id","kind") WHERE "city_ledger_messages"."invoice_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "city_ledger_messages_statement_unique" ON "city_ledger_messages" USING btree ("account_id","entity_id","period_from") WHERE "city_ledger_messages"."kind" = 'statement' and "city_ledger_messages"."sent_by_member_id" is null;