CREATE TABLE "travel_agent_plans" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"rate_plan_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "travel_agent_plans_unique" UNIQUE("agent_id","rate_plan_id")
);
--> statement-breakpoint
CREATE TABLE "travel_agents" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"contact_name" text,
	"phone" text,
	"email" text,
	"iata_number" text,
	"commission_percent" numeric(5, 2),
	"notes" text,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "travel_agents_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "travel_agents_name" CHECK (char_length("travel_agents"."name") between 2 and 120),
	CONSTRAINT "travel_agents_commission" CHECK ("travel_agents"."commission_percent" is null or "travel_agents"."commission_percent" between 0 and 30),
	CONSTRAINT "travel_agents_iata" CHECK ("travel_agents"."iata_number" is null or "travel_agents"."iata_number" ~ '^[0-9]{7,8}$'),
	CONSTRAINT "travel_agents_notes" CHECK ("travel_agents"."notes" is null or char_length("travel_agents"."notes") <= 500)
);
--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "travel_agent_id" uuid;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "agent_reference" text;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "agent_commission_percent" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "travel_agent_plans" ADD CONSTRAINT "travel_agent_plans_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_agent_plans" ADD CONSTRAINT "travel_agent_plans_agent_fk" FOREIGN KEY ("organization_id","agent_id") REFERENCES "public"."travel_agents"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_agent_plans" ADD CONSTRAINT "travel_agent_plans_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_agent_plans" ADD CONSTRAINT "travel_agent_plans_plan_fk" FOREIGN KEY ("property_id","rate_plan_id") REFERENCES "public"."rate_plans"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "travel_agents" ADD CONSTRAINT "travel_agents_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "travel_agent_plans_organization_id_property_id_index" ON "travel_agent_plans" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "travel_agent_plans_rate_plan_id_index" ON "travel_agent_plans" USING btree ("rate_plan_id");--> statement-breakpoint
CREATE INDEX "travel_agents_organization_id_index" ON "travel_agents" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "travel_agents_active_name_unique" ON "travel_agents" USING btree ("organization_id",lower("name")) WHERE "travel_agents"."archived_at" is null;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_travel_agent_fk" FOREIGN KEY ("organization_id","travel_agent_id") REFERENCES "public"."travel_agents"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reservations_travel_agent_index" ON "reservations" USING btree ("organization_id","travel_agent_id","booked_at") WHERE "reservations"."travel_agent_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "reservations_agent_reference_unique" ON "reservations" USING btree ("property_id","travel_agent_id",lower("agent_reference")) WHERE "reservations"."agent_reference" is not null and "reservations"."status" not in ('cancelled', 'no_show');--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_one_holder" CHECK ("reservations"."corporate_account_id" is null or "reservations"."travel_agent_id" is null);--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_agent_fields" CHECK ("reservations"."travel_agent_id" is not null or ("reservations"."agent_reference" is null and "reservations"."agent_commission_percent" is null));--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_agent_reference" CHECK ("reservations"."agent_reference" is null or char_length("reservations"."agent_reference") between 1 and 40);