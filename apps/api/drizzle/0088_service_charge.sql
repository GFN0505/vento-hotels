CREATE TYPE "public"."payroll_days_from" AS ENUM('attendance', 'typed', 'assumed');--> statement-breakpoint
-- The new enum value below must not be used inside this migration: Postgres only allows a value added
-- by ALTER TYPE … ADD VALUE to be used once the transaction that added it has committed.
ALTER TYPE "public"."payroll_rule_kind" ADD VALUE 'service_charge';--> statement-breakpoint
CREATE TABLE "payroll_run_days" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"days" integer NOT NULL,
	"set_by_member_id" uuid NOT NULL,
	"set_by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_run_days_days" CHECK ("payroll_run_days"."days" between 0 and 31)
);
--> statement-breakpoint
CREATE TABLE "payroll_run_pools" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"collected" numeric(14, 2) DEFAULT '0' NOT NULL,
	"retained_percent" numeric(5, 2) NOT NULL,
	"retained" numeric(14, 2) DEFAULT '0' NOT NULL,
	"shared" numeric(14, 2) DEFAULT '0' NOT NULL,
	"units" numeric(10, 1) NOT NULL,
	"sharers" integer NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_run_pools_figures" CHECK ("payroll_run_pools"."retained" >= 0 and "payroll_run_pools"."shared" >= 0 and "payroll_run_pools"."retained_percent" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "service_charge_settings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"retained_percent" numeric(5, 2) DEFAULT '0' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_charge_settings_retained" CHECK ("service_charge_settings"."retained_percent" between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "service_charge_eligible" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "service_charge_points" numeric(4, 1) DEFAULT '1' NOT NULL;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "pension_and_nhf" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_run_lines" ADD COLUMN "engagement" "employee_engagement" DEFAULT 'salaried' NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_run_lines" ADD COLUMN "daily_rate" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "payroll_run_lines" ADD COLUMN "days_worked" integer;--> statement-breakpoint
ALTER TABLE "payroll_run_lines" ADD COLUMN "days_from" "payroll_days_from";--> statement-breakpoint
ALTER TABLE "payroll_run_lines" ADD COLUMN "service_charge_points" numeric(4, 1);--> statement-breakpoint
ALTER TABLE "payroll_run_lines" ADD COLUMN "service_charge_property_id" uuid;--> statement-breakpoint
ALTER TABLE "payroll_run_lines" ADD COLUMN "service_charge_share" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD COLUMN "service_charge_share" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_run_days" ADD CONSTRAINT "payroll_run_days_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_run_days" ADD CONSTRAINT "payroll_run_days_run_fk" FOREIGN KEY ("organization_id","run_id") REFERENCES "public"."payroll_runs"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_run_days" ADD CONSTRAINT "payroll_run_days_employee_fk" FOREIGN KEY ("organization_id","employee_id") REFERENCES "public"."employees"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_run_pools" ADD CONSTRAINT "payroll_run_pools_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_run_pools" ADD CONSTRAINT "payroll_run_pools_run_fk" FOREIGN KEY ("organization_id","run_id") REFERENCES "public"."payroll_runs"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_run_pools" ADD CONSTRAINT "payroll_run_pools_hotel_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_charge_settings" ADD CONSTRAINT "service_charge_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_charge_settings" ADD CONSTRAINT "service_charge_settings_hotel_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payroll_run_days_organization_id_employee_id_index" ON "payroll_run_days" USING btree ("organization_id","employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_run_days_unique" ON "payroll_run_days" USING btree ("run_id","employee_id");--> statement-breakpoint
CREATE INDEX "payroll_run_pools_organization_id_property_id_index" ON "payroll_run_pools" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_run_pools_unique" ON "payroll_run_pools" USING btree ("run_id","property_id");--> statement-breakpoint
CREATE INDEX "service_charge_settings_organization_id_index" ON "service_charge_settings" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "service_charge_settings_hotel_unique" ON "service_charge_settings" USING btree ("property_id");--> statement-breakpoint
ALTER TABLE "payroll_run_lines" ADD CONSTRAINT "payroll_run_lines_share_hotel_fk" FOREIGN KEY ("organization_id","service_charge_property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_service_charge_points" CHECK ("employees"."service_charge_points" between 0.5 and 10);--> statement-breakpoint
ALTER TABLE "payroll_run_lines" ADD CONSTRAINT "payroll_run_lines_days_worked" CHECK (("payroll_run_lines"."days_worked" is null) = ("payroll_run_lines"."days_from" is null)
        and ("payroll_run_lines"."days_worked" is null or "payroll_run_lines"."days_worked" between 0 and "payroll_run_lines"."days_in_month"));--> statement-breakpoint
ALTER TABLE "payroll_run_lines" ADD CONSTRAINT "payroll_run_lines_casual" CHECK (("payroll_run_lines"."engagement" = 'casual') = ("payroll_run_lines"."daily_rate" is not null)
        and ("payroll_run_lines"."engagement" = 'salaried' or "payroll_run_lines"."days_worked" is not null));--> statement-breakpoint
ALTER TABLE "payroll_run_lines" ADD CONSTRAINT "payroll_run_lines_share" CHECK ("payroll_run_lines"."service_charge_share" >= 0
        and ("payroll_run_lines"."service_charge_points" is not null or "payroll_run_lines"."service_charge_property_id" is null)
        and ("payroll_run_lines"."service_charge_property_id" is not null or "payroll_run_lines"."service_charge_share" = 0)
        and ("payroll_run_lines"."service_charge_points" is null or "payroll_run_lines"."days_worked" is not null));--> statement-breakpoint
-- Casual staff's engagement terms: pension and NHF off unless HR turns them on (nigeria-compliance).
UPDATE "employees" SET "pension_and_nhf" = false WHERE "engagement" = 'casual';
--> statement-breakpoint
-- Typed days worked and the pools change only while their run is a draft, like its lines.
CREATE TRIGGER payroll_run_days_draft_only BEFORE INSERT OR UPDATE OR DELETE ON payroll_run_days
  FOR EACH ROW EXECUTE FUNCTION vento_payroll_draft_only();
--> statement-breakpoint
CREATE TRIGGER payroll_run_pools_draft_only BEFORE INSERT OR UPDATE OR DELETE ON payroll_run_pools
  FOR EACH ROW EXECUTE FUNCTION vento_payroll_draft_only();
--> statement-breakpoint
-- As 0085, with the service charge shared among the figures an approved run never changes.
CREATE OR REPLACE FUNCTION vento_payroll_run_locked() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payroll runs are never deleted' USING ERRCODE = '23001';
  END IF;
  IF OLD.status IN ('approved', 'paid') AND (
    (NEW.entity_id, NEW.month, NEW.headcount, NEW.gross, NEW.additions, NEW.paye, NEW.pension,
      NEW.nhf, NEW.other_deductions, NEW.net, NEW.pension_employer, NEW.nsitf, NEW.itf,
      NEW.service_charge_share, NEW.approved_at, NEW.approver_name, NEW.self_approved, NEW.journal_id)
    IS DISTINCT FROM
    (OLD.entity_id, OLD.month, OLD.headcount, OLD.gross, OLD.additions, OLD.paye, OLD.pension,
      OLD.nhf, OLD.other_deductions, OLD.net, OLD.pension_employer, OLD.nsitf, OLD.itf,
      OLD.service_charge_share, OLD.approved_at, OLD.approver_name, OLD.self_approved, OLD.journal_id)
    OR NEW.status NOT IN ('approved', 'paid')
    OR (OLD.status = 'paid' AND NEW IS DISTINCT FROM OLD)
  ) THEN
    RAISE EXCEPTION 'payroll run % is locked', OLD.id USING ERRCODE = '23001';
  END IF;
  IF OLD.status = 'discarded' THEN
    RAISE EXCEPTION 'payroll run % was discarded', OLD.id USING ERRCODE = '23001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$ LANGUAGE plpgsql;
