CREATE TABLE "pos_check_commands" (
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"check_id" uuid NOT NULL,
	"command_key" uuid NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pos_check_commands_check_id_command_key_pk" PRIMARY KEY("check_id","command_key"),
	CONSTRAINT "pos_check_commands_kind" CHECK ("pos_check_commands"."kind" in ('bill', 'split', 'merge'))
);
--> statement-breakpoint
ALTER TABLE "pos_checks" DROP CONSTRAINT "pos_checks_status";--> statement-breakpoint
ALTER TABLE "pos_check_lines" DROP CONSTRAINT "pos_check_lines_ticket_fk";
--> statement-breakpoint
ALTER TABLE "pos_check_lines" DROP CONSTRAINT "pos_check_lines_void_ticket_fk";
--> statement-breakpoint
ALTER TABLE "payments" ALTER COLUMN "folio_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "pos_check_id" uuid;--> statement-breakpoint
ALTER TABLE "pos_checks" ADD COLUMN "billed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pos_checks" ADD COLUMN "bill_copies" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pos_checks" ADD COLUMN "taxes" jsonb;--> statement-breakpoint
ALTER TABLE "pos_checks" ADD COLUMN "paid_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pos_checks" ADD COLUMN "split_from_id" uuid;--> statement-breakpoint
ALTER TABLE "pos_checks" ADD COLUMN "merged_into_id" uuid;--> statement-breakpoint
ALTER TABLE "pos_check_commands" ADD CONSTRAINT "pos_check_commands_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_commands" ADD CONSTRAINT "pos_check_commands_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_commands" ADD CONSTRAINT "pos_check_commands_check_fk" FOREIGN KEY ("property_id","check_id") REFERENCES "public"."pos_checks"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pos_check_commands_organization_id_property_id_index" ON "pos_check_commands" USING btree ("organization_id","property_id");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_pos_check_fk" FOREIGN KEY ("property_id","pos_check_id") REFERENCES "public"."pos_checks"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD CONSTRAINT "pos_check_lines_ticket_fk" FOREIGN KEY ("property_id","ticket_id") REFERENCES "public"."pos_tickets"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD CONSTRAINT "pos_check_lines_void_ticket_fk" FOREIGN KEY ("property_id","void_ticket_id") REFERENCES "public"."pos_tickets"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payments_pos_check_id_index" ON "payments" USING btree ("pos_check_id");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_target" CHECK (("payments"."folio_id" is null) <> ("payments"."pos_check_id" is null));--> statement-breakpoint
ALTER TABLE "pos_checks" ADD CONSTRAINT "pos_checks_status" CHECK ("pos_checks"."status" in ('open', 'billed', 'paid', 'merged'));