CREATE TABLE "late_check_out_rules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"effective_from" date NOT NULL,
	"half_until" time DEFAULT '18:00' NOT NULL,
	"before_percent" numeric(7, 4) DEFAULT '50' NOT NULL,
	"after_percent" numeric(7, 4) DEFAULT '100' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "late_check_out_rules_effective" UNIQUE("property_id","effective_from"),
	CONSTRAINT "late_check_out_rules_percents" CHECK ("late_check_out_rules"."before_percent" between 0 and 100 and "late_check_out_rules"."after_percent" between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "late_check_out_rules" ADD CONSTRAINT "late_check_out_rules_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "late_check_out_rules" ADD CONSTRAINT "late_check_out_rules_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "late_check_out_rules_organization_id_property_id_effective_from_index" ON "late_check_out_rules" USING btree ("organization_id","property_id","effective_from");--> statement-breakpoint
-- Every hotel starts on the owner's rule (half the night's rate until 18:00, a full night after),
-- in force from before any stay it could charge.
INSERT INTO "late_check_out_rules" ("organization_id", "property_id", "effective_from")
  SELECT "organization_id", "id", DATE '2000-01-01' FROM "properties"
  ON CONFLICT ("property_id", "effective_from") DO NOTHING;
