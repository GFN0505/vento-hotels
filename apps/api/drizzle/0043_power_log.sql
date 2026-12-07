CREATE TYPE "public"."power_log_outcome" AS ENUM('applied', 'superseded');--> statement-breakpoint
CREATE TABLE "power_generators" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"name" text NOT NULL,
	"tank_litres" integer NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "power_generators_name" CHECK (char_length("power_generators"."name") between 2 and 60),
	CONSTRAINT "power_generators_tank" CHECK ("power_generators"."tank_litres" between 1 and 1000000)
);
--> statement-breakpoint
CREATE TABLE "power_log_days" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"grid_hours" numeric(10, 1) NOT NULL,
	"generator_hours" numeric(10, 1) NOT NULL,
	"solar_kwh" numeric(10, 1) NOT NULL,
	"diesel_used" numeric(10, 1) NOT NULL,
	"diesel_added" numeric(10, 1) NOT NULL,
	"price_per_litre" numeric(14, 2),
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"supplier" text,
	"dip" numeric(10, 1),
	"note" text,
	"saved_by_member_id" uuid NOT NULL,
	"saved_by_name" text NOT NULL,
	"saved_at" timestamp with time zone NOT NULL,
	"device_id" uuid,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "power_log_days_one_per_date" UNIQUE("property_id","business_date"),
	CONSTRAINT "power_log_days_quantities" CHECK ("power_log_days"."grid_hours" between 0 and 24 and "power_log_days"."generator_hours" >= 0 and "power_log_days"."solar_kwh" >= 0 and "power_log_days"."diesel_used" >= 0 and "power_log_days"."diesel_added" >= 0 and ("power_log_days"."dip" is null or "power_log_days"."dip" >= 0)),
	CONSTRAINT "power_log_days_delivery" CHECK (("power_log_days"."diesel_added" > 0) = ("power_log_days"."price_per_litre" is not null) and ("power_log_days"."price_per_litre" is null or "power_log_days"."price_per_litre" > 0) and ("power_log_days"."supplier" is null or "power_log_days"."diesel_added" > 0)),
	CONSTRAINT "power_log_days_currency" CHECK ("power_log_days"."currency" = 'NGN')
);
--> statement-breakpoint
CREATE TABLE "power_log_saves" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"outcome" "power_log_outcome" NOT NULL,
	"message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "power_log_saves_key_unique" UNIQUE("organization_id","idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "power_targets" (
	"property_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"per_occupied_room" numeric(14, 2),
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "power_targets_amount" CHECK ("power_targets"."per_occupied_room" is null or "power_targets"."per_occupied_room" > 0)
);
--> statement-breakpoint
ALTER TABLE "power_generators" ADD CONSTRAINT "power_generators_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "power_generators" ADD CONSTRAINT "power_generators_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "power_log_days" ADD CONSTRAINT "power_log_days_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "power_log_days" ADD CONSTRAINT "power_log_days_saved_by_member_id_members_id_fk" FOREIGN KEY ("saved_by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "power_log_days" ADD CONSTRAINT "power_log_days_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "power_log_days" ADD CONSTRAINT "power_log_days_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "power_log_saves" ADD CONSTRAINT "power_log_saves_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "power_log_saves" ADD CONSTRAINT "power_log_saves_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "power_targets" ADD CONSTRAINT "power_targets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "power_targets" ADD CONSTRAINT "power_targets_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "power_generators_organization_id_index" ON "power_generators" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "power_generators_property_id_index" ON "power_generators" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "power_log_days_organization_id_property_id_business_date_index" ON "power_log_days" USING btree ("organization_id","property_id","business_date");--> statement-breakpoint
CREATE INDEX "power_log_saves_property_id_business_date_index" ON "power_log_saves" USING btree ("property_id","business_date");--> statement-breakpoint
CREATE INDEX "power_targets_organization_id_index" ON "power_targets" USING btree ("organization_id");--> statement-breakpoint
-- Every key a device sent and its answer, written once: a late retry is recognised forever.
CREATE TRIGGER power_log_saves_append_only BEFORE UPDATE OR DELETE ON "power_log_saves"
  FOR EACH ROW EXECUTE FUNCTION vento_forbid_update_delete();
