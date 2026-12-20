CREATE TYPE "public"."leave_status" AS ENUM('pending', 'approved', 'declined', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."leave_type" AS ENUM('annual', 'sick', 'maternity', 'paternity', 'compassionate', 'unpaid');--> statement-breakpoint
ALTER TYPE "public"."payroll_rule_kind" ADD VALUE 'leave_minimums';--> statement-breakpoint
CREATE TABLE "leave_brought_in" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"type" "leave_type" NOT NULL,
	"days_taken" integer NOT NULL,
	"import_job_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leave_brought_in_days" CHECK ("leave_brought_in"."days_taken" between 0 and 365)
);
--> statement-breakpoint
CREATE TABLE "leave_entitlements" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"type" "leave_type" NOT NULL,
	"days_per_year" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leave_entitlements_days" CHECK ("leave_entitlements"."days_per_year" between 0 and 365 and "leave_entitlements"."type" <> 'unpaid')
);
--> statement-breakpoint
CREATE TABLE "leave_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"type" "leave_type" NOT NULL,
	"first_day" date NOT NULL,
	"last_day" date NOT NULL,
	"days" integer NOT NULL,
	"note" text,
	"status" "leave_status" DEFAULT 'pending' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"entered_by_member_id" uuid NOT NULL,
	"entered_by_name" text NOT NULL,
	"decided_by_member_id" uuid,
	"decided_by_name" text,
	"decided_at" timestamp with time zone,
	"decision_reason" text,
	"self_approved" boolean DEFAULT false NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leave_requests_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "leave_requests_days" CHECK ("leave_requests"."last_day" >= "leave_requests"."first_day" and "leave_requests"."days" = ("leave_requests"."last_day" - "leave_requests"."first_day") + 1
        and extract(year from "leave_requests"."first_day") = extract(year from "leave_requests"."last_day")),
	CONSTRAINT "leave_requests_decided" CHECK (("leave_requests"."status" = 'pending') = ("leave_requests"."decided_at" is null))
);
--> statement-breakpoint
ALTER TABLE "payroll_run_lines" ADD COLUMN "unpaid_leave_dates" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "payroll_run_lines" ADD COLUMN "unpaid_leave" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "leave_brought_in" ADD CONSTRAINT "leave_brought_in_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_brought_in" ADD CONSTRAINT "leave_brought_in_import_job_id_import_jobs_id_fk" FOREIGN KEY ("import_job_id") REFERENCES "public"."import_jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_brought_in" ADD CONSTRAINT "leave_brought_in_employee_fk" FOREIGN KEY ("organization_id","employee_id") REFERENCES "public"."employees"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_entitlements" ADD CONSTRAINT "leave_entitlements_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_entitlements" ADD CONSTRAINT "leave_entitlements_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_entered_by_member_id_members_id_fk" FOREIGN KEY ("entered_by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_decided_by_member_id_members_id_fk" FOREIGN KEY ("decided_by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_employee_fk" FOREIGN KEY ("organization_id","employee_id") REFERENCES "public"."employees"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "leave_brought_in_unique" ON "leave_brought_in" USING btree ("employee_id","year","type");--> statement-breakpoint
CREATE INDEX "leave_brought_in_import_job_id_index" ON "leave_brought_in" USING btree ("import_job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "leave_entitlements_unique" ON "leave_entitlements" USING btree ("organization_id","entity_id","type");--> statement-breakpoint
CREATE INDEX "leave_requests_organization_id_employee_id_first_day_index" ON "leave_requests" USING btree ("organization_id","employee_id","first_day");--> statement-breakpoint
CREATE INDEX "leave_requests_organization_id_status_index" ON "leave_requests" USING btree ("organization_id","status");--> statement-breakpoint
ALTER TABLE "payroll_run_lines" ADD CONSTRAINT "payroll_run_lines_unpaid_leave" CHECK ("payroll_run_lines"."unpaid_leave" >= 0);