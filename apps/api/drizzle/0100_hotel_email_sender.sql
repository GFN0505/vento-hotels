-- Every hotel's own email sender (decision 0049): <email_sender>@<sending domain>, unique across
-- every group. Added empty, filled below, then required. Every step is guarded so a database that
-- ran this branch's earlier 0099 (local dev and test) runs it again unchanged.
ALTER TABLE "properties" ADD COLUMN IF NOT EXISTS "email_sender" text;--> statement-breakpoint
-- A hotel with a booking site keeps its slug (the address it already sent from); the rest get
-- their name as a slug, with -2, -3… when it's taken, oldest hotel first. Role and shared
-- addresses (no-reply, postmaster…) are never a hotel's: they get -hotel. The rule of
-- apps/api/src/tenancy/email-sender.ts except accents: that folds é to e, this drops it ("Café"
-- gives caf), since unaccent isn't installed. Existing hotels keep what this gives them.
DO $$
DECLARE
  r record;
  base text;
  candidate text;
  n integer;
  reserved text[] := ARRAY['no-reply', 'noreply', 'bookings', 'postmaster', 'abuse', 'hostmaster',
    'webmaster', 'mailer-daemon', 'admin', 'support', 'info', 'hello', 'billing', 'security',
    'root', 'vento', 'vento-hotels'];
BEGIN
  FOR r IN
    SELECT p.id, p.name, s.slug
    FROM properties p
    LEFT JOIN booking_sites s ON s.organization_id = p.organization_id AND s.property_id = p.id
    WHERE p.email_sender IS NULL
    ORDER BY (s.slug IS NULL), p.created_at, p.id
  LOOP
    IF r.slug IS NOT NULL THEN
      base := r.slug;
    ELSE
      base := regexp_replace(lower(r.name), '[^a-z0-9]+', '-', 'g');
      base := regexp_replace(base, '^-+|-+$', '', 'g');
      base := regexp_replace(left(base, 50), '-+$', '');
      IF length(base) < 3 THEN
        base := ltrim(base || '-hotel', '-');
      END IF;
    END IF;
    IF base = ANY (reserved) THEN
      base := base || '-hotel';
    END IF;
    candidate := base;
    n := 1;
    WHILE EXISTS (SELECT 1 FROM properties WHERE email_sender = candidate) LOOP
      n := n + 1;
      candidate := regexp_replace(left(base, 56), '-+$', '') || '-' || n;
    END LOOP;
    UPDATE properties SET email_sender = candidate WHERE id = r.id;
  END LOOP;
END $$;--> statement-breakpoint
ALTER TABLE "properties" ALTER COLUMN "email_sender" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "properties_email_sender_unique" ON "properties" USING btree ("email_sender");--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'properties_email_sender_format') THEN
    ALTER TABLE "properties" ADD CONSTRAINT "properties_email_sender_format" CHECK ("properties"."email_sender" ~ '^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$');
  END IF;
END $$;
