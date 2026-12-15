ALTER TYPE "public"."journal_source" ADD VALUE 'opening_invoice';--> statement-breakpoint
ALTER TABLE "city_ledger_invoices" ADD COLUMN "journal_id" uuid;--> statement-breakpoint
ALTER TABLE "city_ledger_invoices" ADD COLUMN "void_journal_id" uuid;--> statement-breakpoint
ALTER TABLE "city_ledger_invoices" ADD CONSTRAINT "city_ledger_invoices_journal_fk" FOREIGN KEY ("entity_id","journal_id") REFERENCES "public"."ledger_journals"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "city_ledger_invoices" ADD CONSTRAINT "city_ledger_invoices_void_journal_fk" FOREIGN KEY ("entity_id","void_journal_id") REFERENCES "public"."ledger_journals"("entity_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "city_ledger_invoices_journal_id_index" ON "city_ledger_invoices" USING btree ("journal_id") WHERE "city_ledger_invoices"."journal_id" is not null;--> statement-breakpoint
CREATE INDEX "city_ledger_invoices_void_journal_id_index" ON "city_ledger_invoices" USING btree ("void_journal_id") WHERE "city_ledger_invoices"."void_journal_id" is not null;--> statement-breakpoint
ALTER TABLE "city_ledger_invoices" ADD CONSTRAINT "city_ledger_invoices_journal" CHECK (("city_ledger_invoices"."journal_id" is null and "city_ledger_invoices"."void_journal_id" is null) or "city_ledger_invoices"."kind" = 'opening');--> statement-breakpoint
-- Every opening city ledger invoice names a hotel (owner, 15 Dec 2026), so each hotel's Owed to us
-- adds up to All hotels. The invoice stays frozen (decision 0034), but a hotel-less opening balance
-- may be given its hotel once (property_id is set once, like the void columns), and a voided one its
-- void journal once.
DROP TRIGGER city_ledger_invoices_guard ON "city_ledger_invoices";--> statement-breakpoint
CREATE TRIGGER city_ledger_invoices_guard BEFORE UPDATE OR DELETE ON "city_ledger_invoices"
  FOR EACH ROW EXECUTE FUNCTION vento_set_once('~status', 'voided_at', 'voided_by_member_id',
    'voided_by_name', 'void_reason', 'void_business_date', 'einvoice_status', 'einvoice_reference',
    'einvoice_qr', 'einvoice_submitted_at', 'property_id', 'void_journal_id');--> statement-breakpoint
-- Opening balances brought in before then: the company's hotel when it has exactly one (archived
-- hotels counted, so an ambiguous company is never guessed). The rest stay without a hotel and
-- count only where every hotel of their company is in view; the demo's once script names theirs.
UPDATE "city_ledger_invoices" i SET "property_id" = p."id"
  FROM "properties" p
  WHERE i."kind" = 'opening' AND i."property_id" IS NULL
    AND p."entity_id" = i."entity_id" AND p."organization_id" = i."organization_id"
    AND (SELECT count(*) FROM "properties" q WHERE q."entity_id" = i."entity_id") = 1;
