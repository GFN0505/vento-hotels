-- Stage 6 brick 1 (spec: stage-6-analytics.md, "Behind the scenes"): a day close stays frozen, with
-- one exception, the once backfill to figures version 2. It may add the room revenue, the channels
-- (adding up to the close) and on the books (null) to a version 1 close; every frozen figure and
-- column stays as it was.
CREATE OR REPLACE FUNCTION vento_day_close_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND OLD.figures->>'schemaVersion' = '1'
    AND NEW.figures->>'schemaVersion' = '2'
    AND (NEW.figures - 'schemaVersion' - 'channels' - 'onTheBooks' - 'rooms')
      = (OLD.figures - 'schemaVersion' - 'rooms')
    AND ((NEW.figures->'rooms') - 'roomRevenue') = (OLD.figures->'rooms')
    AND jsonb_typeof(NEW.figures->'channels') = 'array'
    -- The channels add up to the close: their room revenue to the room revenue added, their nights
    -- to the frozen occupied count. On the books can't be rebuilt, so a backfill leaves it null.
    AND (NEW.figures->'rooms'->>'roomRevenue')::numeric = (
      SELECT coalesce(sum((c->>'roomRevenue')::numeric), 0)
      FROM jsonb_array_elements(NEW.figures->'channels') c)
    AND (NEW.figures->'rooms'->>'occupied')::int = (
      SELECT coalesce(sum((c->>'nights')::int), 0)
      FROM jsonb_array_elements(NEW.figures->'channels') c)
    AND NEW.figures->'onTheBooks' = 'null'::jsonb
    AND (to_jsonb(NEW) - 'figures' - 'updated_at') = (to_jsonb(OLD) - 'figures' - 'updated_at')
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '% on % is not allowed: this table is append-only. Write a reversing row instead.',
    TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
DROP TRIGGER day_closes_insert_only ON "day_closes";--> statement-breakpoint
CREATE TRIGGER day_closes_insert_only BEFORE UPDATE OR DELETE ON "day_closes"
  FOR EACH ROW EXECUTE FUNCTION vento_day_close_guard();
