DROP INDEX "bills_invoice_number_unique";--> statement-breakpoint
ALTER TABLE "group_settings" ADD COLUMN "market_rate_tolerance_percent" integer DEFAULT 20 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "bills_invoice_number_unique" ON "bills" USING btree ("supplier_id",lower(regexp_replace("supplier_invoice_number", '[[:space:]]', '', 'g'))) WHERE "bills"."status" <> 'void';--> statement-breakpoint
ALTER TABLE "group_settings" ADD CONSTRAINT "group_settings_market_rate_tolerance" CHECK ("group_settings"."market_rate_tolerance_percent" between 1 and 100);