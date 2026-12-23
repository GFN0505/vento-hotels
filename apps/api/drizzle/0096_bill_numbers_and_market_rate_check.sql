-- Renumbered from 0095 after main took that number; every step is safe to re-run on databases
-- that applied it under the old number.-- D43: the unique index below ignores capitals and spaces. Bills that are already twins under
-- that rule (a supplier with live "INV 2041" and "inv2041") would make it fail half-way, so stop
-- first and name them: finance voids or renumbers one of each pair, then the deploy is rerun.
-- Nothing is changed silently.
DO $$
DECLARE
  twins text;
BEGIN
  SELECT string_agg(format('organization %s, supplier %s: %s', organization_id, supplier_id, numbers), E'\n')
    INTO twins
    FROM (
      SELECT organization_id, supplier_id,
             string_agg(format('%s (%s, %s)', supplier_invoice_number, id, status), ', ' ORDER BY created_at) AS numbers
        FROM bills
       WHERE status <> 'void'
       GROUP BY organization_id, supplier_id,
                lower(regexp_replace(supplier_invoice_number, '[ \t\n\r\f\v]', '', 'g'))
      HAVING count(*) > 1
    ) d;
  IF twins IS NOT NULL THEN
    RAISE EXCEPTION 'Bills with the same supplier invoice number apart from capitals and spaces. Void or renumber one of each before this migration:%', E'\n' || twins;
  END IF;
END $$;--> statement-breakpoint
DROP INDEX IF EXISTS "bills_invoice_number_unique";--> statement-breakpoint
ALTER TABLE "group_settings" ADD COLUMN IF NOT EXISTS "market_rate_tolerance_percent" integer DEFAULT 20 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "bills_invoice_number_unique" ON "bills" USING btree ("supplier_id",lower(regexp_replace("supplier_invoice_number", '[ \t\n\r\f\v]', '', 'g'))) WHERE "bills"."status" <> 'void';--> statement-breakpoint
ALTER TABLE "group_settings" DROP CONSTRAINT IF EXISTS "group_settings_market_rate_tolerance";--> statement-breakpoint
ALTER TABLE "group_settings" ADD CONSTRAINT "group_settings_market_rate_tolerance" CHECK ("group_settings"."market_rate_tolerance_percent" between 1 and 100);