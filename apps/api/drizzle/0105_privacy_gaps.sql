CREATE TABLE "reveal_counts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Rebuilding guests.search rewrites the guests table under an exclusive lock. Quick on today's
-- groups; once groups are large, run it in a quiet window (not during night audit or check-in).
ALTER TABLE "guests" drop column "search";--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "search" text GENERATED ALWAYS AS (lower(first_name || ' ' || last_name)) STORED NOT NULL;--> statement-breakpoint
-- Dropping the column took its trigram index with it (drizzle-kit doesn't see that).
CREATE INDEX "guests_search_trgm_index" ON "guests" USING gin ("search" gin_trgm_ops);--> statement-breakpoint
ALTER TABLE "reveal_counts" ADD CONSTRAINT "reveal_counts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "reveal_counts_organization_id_member_id_kind_window_start_index" ON "reveal_counts" USING btree ("organization_id","member_id","kind","window_start");--> statement-breakpoint
CREATE INDEX "reveal_counts_organization_id_kind_window_start_index" ON "reveal_counts" USING btree ("organization_id","kind","window_start");