CREATE TYPE "public"."night_audit_status" AS ENUM('posting', 'interrupted', 'completed');--> statement-breakpoint
CREATE TYPE "public"."night_audit_step" AS ENUM('posting', 'closing');--> statement-breakpoint
CREATE TABLE "day_closes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"entity_id" uuid NOT NULL,
	"entity_name" text NOT NULL,
	"vat_registered" boolean NOT NULL,
	"run_id" uuid NOT NULL,
	"closed_at" timestamp with time zone NOT NULL,
	"closed_by_member_id" uuid NOT NULL,
	"closed_by_name" text NOT NULL,
	"first_close" boolean NOT NULL,
	"figures" jsonb NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "day_closes_one_per_date" UNIQUE("property_id","business_date"),
	CONSTRAINT "day_closes_currency" CHECK ("day_closes"."currency" = 'NGN')
);
--> statement-breakpoint
CREATE TABLE "night_audit_runs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"status" "night_audit_status" DEFAULT 'posting' NOT NULL,
	"step" "night_audit_step" DEFAULT 'posting' NOT NULL,
	"started_by_member_id" uuid NOT NULL,
	"started_by_user_id" text NOT NULL,
	"started_by_name" text NOT NULL,
	"device_id" uuid,
	"device_name" text,
	"started_at" timestamp with time zone NOT NULL,
	"stays_total" integer DEFAULT 0 NOT NULL,
	"stays_done" integer DEFAULT 0 NOT NULL,
	"nights_posted" integer DEFAULT 0 NOT NULL,
	"gross_posted" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"error_code" text,
	"completed_at" timestamp with time zone,
	"day_close_id" uuid,
	"idempotency_key" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "night_audit_runs_property_id_id_unique" UNIQUE("property_id","id"),
	CONSTRAINT "night_audit_runs_one_per_date" UNIQUE("property_id","business_date"),
	CONSTRAINT "night_audit_runs_key_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "night_audit_runs_completed" CHECK (("night_audit_runs"."status" = 'completed') = ("night_audit_runs"."completed_at" is not null and "night_audit_runs"."day_close_id" is not null)),
	CONSTRAINT "night_audit_runs_progress" CHECK ("night_audit_runs"."stays_done" >= 0 and "night_audit_runs"."stays_total" >= 0 and "night_audit_runs"."nights_posted" >= 0)
);
--> statement-breakpoint
ALTER TABLE "cashier_shifts" ADD COLUMN "closed_by_member_id" uuid;--> statement-breakpoint
ALTER TABLE "cashier_shifts" ADD COLUMN "closed_by_name" text;--> statement-breakpoint
ALTER TABLE "cashier_shifts" ADD COLUMN "close_other_reason" text;--> statement-breakpoint
ALTER TABLE "day_closes" ADD CONSTRAINT "day_closes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "day_closes" ADD CONSTRAINT "day_closes_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "day_closes" ADD CONSTRAINT "day_closes_run_fk" FOREIGN KEY ("property_id","run_id") REFERENCES "public"."night_audit_runs"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "night_audit_runs" ADD CONSTRAINT "night_audit_runs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "night_audit_runs" ADD CONSTRAINT "night_audit_runs_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "night_audit_runs" ADD CONSTRAINT "night_audit_runs_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "day_closes_organization_id_property_id_business_date_index" ON "day_closes" USING btree ("organization_id","property_id","business_date");--> statement-breakpoint
CREATE INDEX "night_audit_runs_organization_id_property_id_index" ON "night_audit_runs" USING btree ("organization_id","property_id");--> statement-breakpoint
ALTER TABLE "cashier_shifts" ADD CONSTRAINT "cashier_shifts_close_other" CHECK ("cashier_shifts"."closed_by_member_id" is null or "cashier_shifts"."closed_by_member_id" = "cashier_shifts"."member_id" or ("cashier_shifts"."close_other_reason" is not null and "cashier_shifts"."closed_by_name" is not null));--> statement-breakpoint
-- A day close is frozen: later mistakes are corrections on a later date (decision 0036).
CREATE TRIGGER day_closes_insert_only BEFORE UPDATE OR DELETE ON "day_closes"
  FOR EACH ROW EXECUTE FUNCTION vento_forbid_update_delete();--> statement-breakpoint
-- A run's status only moves forward (posting ↔ interrupted, then completed), its hotel and date
-- never change, and a completed run is never touched again or deleted.
CREATE OR REPLACE FUNCTION vento_night_audit_run_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A night audit run can''t be deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'completed' THEN
    RAISE EXCEPTION 'A completed night audit run can''t be changed.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.property_id <> OLD.property_id OR NEW.business_date <> OLD.business_date
    OR NEW.organization_id <> OLD.organization_id OR NEW.started_at <> OLD.started_at
    OR NEW.started_by_member_id <> OLD.started_by_member_id THEN
    RAISE EXCEPTION 'A night audit run''s hotel, date and starter can''t be changed.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER night_audit_runs_guard BEFORE UPDATE OR DELETE ON "night_audit_runs"
  FOR EACH ROW EXECUTE FUNCTION vento_night_audit_run_guard();
