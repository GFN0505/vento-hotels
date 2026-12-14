ALTER TYPE "public"."journal_source" ADD VALUE 'night_audit';--> statement-breakpoint
ALTER TABLE "ledger_journal_lines" ADD COLUMN "unmapped_kind" "ledger_mapping_kind";--> statement-breakpoint
ALTER TABLE "ledger_journal_lines" ADD COLUMN "unmapped_key" text;--> statement-breakpoint
ALTER TABLE "ledger_journals" ADD COLUMN "property_id" uuid;--> statement-breakpoint
ALTER TABLE "ledger_journals" ADD COLUMN "business_date" date;--> statement-breakpoint
ALTER TABLE "ledger_journals" ADD CONSTRAINT "ledger_journals_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ledger_journals_property_id_index" ON "ledger_journals" USING btree ("property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_journals_night_audit_unique" ON "ledger_journals" USING btree ("entity_id","property_id","business_date") WHERE "ledger_journals"."property_id" is not null;--> statement-breakpoint
ALTER TABLE "ledger_journal_lines" ADD CONSTRAINT "ledger_journal_lines_unmapped" CHECK (("ledger_journal_lines"."unmapped_kind" is null) = ("ledger_journal_lines"."unmapped_key" is null));--> statement-breakpoint
ALTER TABLE "ledger_journals" ADD CONSTRAINT "ledger_journals_night_audit" CHECK (("ledger_journals"."source"::text = 'night_audit') = ("ledger_journals"."property_id" is not null and "ledger_journals"."business_date" is not null)
        and ("ledger_journals"."business_date" is null or "ledger_journals"."business_date" = "ledger_journals"."date"));