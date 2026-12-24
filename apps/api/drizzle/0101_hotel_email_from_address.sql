-- White-label sender (decision 0049): a hotel's own-domain address, set by the Vento team. Guarded
-- so a database that ran this branch's earlier 0100 (local dev and test) runs it again unchanged.
ALTER TABLE "properties" ADD COLUMN IF NOT EXISTS "email_from_address" text;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'properties_email_from_address_format') THEN
    ALTER TABLE "properties" ADD CONSTRAINT "properties_email_from_address_format" CHECK ("properties"."email_from_address" is null or "properties"."email_from_address" ~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$');
  END IF;
END $$;
