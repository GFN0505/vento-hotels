CREATE TYPE "public"."employee_engagement" AS ENUM('salaried', 'casual');--> statement-breakpoint
CREATE TYPE "public"."employee_status" AS ENUM('active', 'left');--> statement-breakpoint
CREATE TYPE "public"."payroll_rule_kind" AS ENUM('paye_bands', 'paye_reliefs', 'pension', 'nhf', 'nsitf', 'itf');--> statement-breakpoint
ALTER TYPE "public"."import_kind" ADD VALUE 'employees';--> statement-breakpoint
CREATE TABLE "employee_hotels" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "employee_pay" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"component_id" uuid NOT NULL,
	"amount" numeric(14, 2),
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"effective_from" date NOT NULL,
	"set_by_name" text NOT NULL,
	"import_job_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employee_pay_amount" CHECK ("employee_pay"."amount" is null or "employee_pay"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "employee_ytd" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"tax_year" integer NOT NULL,
	"gross" numeric(14, 2) NOT NULL,
	"paye" numeric(14, 2) NOT NULL,
	"pension" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"months" integer NOT NULL,
	"set_by_name" text NOT NULL,
	"import_job_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employee_ytd_figures" CHECK ("employee_ytd"."gross" >= 0 and "employee_ytd"."paye" >= 0 and "employee_ytd"."pension" >= 0 and "employee_ytd"."months" between 0 and 12)
);
--> statement-breakpoint
CREATE TABLE "employees" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"staff_number" text NOT NULL,
	"full_name" text NOT NULL,
	"phone" text NOT NULL,
	"email" text,
	"department" "ledger_department" NOT NULL,
	"job_title" text NOT NULL,
	"start_date" date NOT NULL,
	"engagement" "employee_engagement" NOT NULL,
	"daily_rate" numeric(14, 2),
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"state_of_residence" text,
	"tax_id_cipher" text,
	"pfa" text,
	"pension_number_cipher" text,
	"nhf_number_cipher" text,
	"bank_name" text,
	"account_number_cipher" text,
	"account_last4" text,
	"account_name" text,
	"member_id" uuid,
	"status" "employee_status" DEFAULT 'active' NOT NULL,
	"left_on" date,
	"left_reason" text,
	"archived_at" timestamp with time zone,
	"archive_reason" text,
	"import_job_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"idempotency_key" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employees_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "employees_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "employees_name" CHECK (char_length("employees"."full_name") between 2 and 120),
	CONSTRAINT "employees_account_last4" CHECK ("employees"."account_last4" is null or "employees"."account_last4" ~ '^[0-9]{4}$'),
	CONSTRAINT "employees_bank_complete" CHECK (("employees"."bank_name" is null) = ("employees"."account_number_cipher" is null)
        and ("employees"."account_number_cipher" is null) = ("employees"."account_last4" is null)
        and ("employees"."account_number_cipher" is null) = ("employees"."account_name" is null)),
	CONSTRAINT "employees_daily_rate" CHECK (("employees"."engagement" = 'casual') = ("employees"."daily_rate" is not null)
        and ("employees"."daily_rate" is null or "employees"."daily_rate" > 0)),
	CONSTRAINT "employees_left" CHECK (("employees"."status" = 'left') = ("employees"."left_on" is not null and "employees"."left_reason" is not null)
        and ("employees"."left_on" is null or "employees"."left_on" >= "employees"."start_date")),
	CONSTRAINT "employees_archived" CHECK ("employees"."archived_at" is null or ("employees"."status" = 'left' and "employees"."archive_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "pay_components" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"taxable" boolean NOT NULL,
	"pensionable" boolean NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pay_components_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "pay_components_name" CHECK (char_length("pay_components"."name") between 2 and 40)
);
--> statement-breakpoint
CREATE TABLE "payroll_rules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"kind" "payroll_rule_kind" NOT NULL,
	"state" text,
	"effective_from" date NOT NULL,
	"values" jsonb NOT NULL,
	"source" text NOT NULL,
	"added_by_name" text NOT NULL,
	"verified_by_member_id" uuid,
	"verified_by_name" text,
	"verified_at" timestamp with time zone,
	"verified_source" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_rules_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "payroll_rules_verified" CHECK (("payroll_rules"."verified_by_name" is null) = ("payroll_rules"."verified_at" is null)
        and ("payroll_rules"."verified_at" is null) = ("payroll_rules"."verified_source" is null))
);
--> statement-breakpoint
ALTER TABLE "employee_hotels" ADD CONSTRAINT "employee_hotels_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_hotels" ADD CONSTRAINT "employee_hotels_employee_fk" FOREIGN KEY ("organization_id","employee_id") REFERENCES "public"."employees"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_hotels" ADD CONSTRAINT "employee_hotels_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_pay" ADD CONSTRAINT "employee_pay_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_pay" ADD CONSTRAINT "employee_pay_import_job_id_import_jobs_id_fk" FOREIGN KEY ("import_job_id") REFERENCES "public"."import_jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_pay" ADD CONSTRAINT "employee_pay_employee_fk" FOREIGN KEY ("organization_id","employee_id") REFERENCES "public"."employees"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_pay" ADD CONSTRAINT "employee_pay_component_fk" FOREIGN KEY ("organization_id","component_id") REFERENCES "public"."pay_components"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_ytd" ADD CONSTRAINT "employee_ytd_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_ytd" ADD CONSTRAINT "employee_ytd_import_job_id_import_jobs_id_fk" FOREIGN KEY ("import_job_id") REFERENCES "public"."import_jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_ytd" ADD CONSTRAINT "employee_ytd_employee_fk" FOREIGN KEY ("organization_id","employee_id") REFERENCES "public"."employees"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_import_job_id_import_jobs_id_fk" FOREIGN KEY ("import_job_id") REFERENCES "public"."import_jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_components" ADD CONSTRAINT "pay_components_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_rules" ADD CONSTRAINT "payroll_rules_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_rules" ADD CONSTRAINT "payroll_rules_verified_by_member_id_members_id_fk" FOREIGN KEY ("verified_by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "employee_hotels_organization_id_property_id_index" ON "employee_hotels" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "employee_hotels_unique" ON "employee_hotels" USING btree ("employee_id","property_id");--> statement-breakpoint
CREATE INDEX "employee_pay_organization_id_employee_id_component_id_effective_from_index" ON "employee_pay" USING btree ("organization_id","employee_id","component_id","effective_from");--> statement-breakpoint
CREATE INDEX "employee_pay_import_job_id_index" ON "employee_pay" USING btree ("import_job_id");--> statement-breakpoint
CREATE INDEX "employee_ytd_import_job_id_index" ON "employee_ytd" USING btree ("import_job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "employee_ytd_unique" ON "employee_ytd" USING btree ("employee_id","tax_year");--> statement-breakpoint
CREATE INDEX "employees_organization_id_status_index" ON "employees" USING btree ("organization_id","status");--> statement-breakpoint
CREATE INDEX "employees_entity_id_index" ON "employees" USING btree ("entity_id");--> statement-breakpoint
CREATE INDEX "employees_import_job_id_index" ON "employees" USING btree ("import_job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "employees_staff_number_unique" ON "employees" USING btree ("organization_id",upper("staff_number"));--> statement-breakpoint
CREATE UNIQUE INDEX "employees_member_unique" ON "employees" USING btree ("organization_id","member_id") WHERE "employees"."member_id" is not null;--> statement-breakpoint
CREATE INDEX "pay_components_organization_id_index" ON "pay_components" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pay_components_name_unique" ON "pay_components" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_rules_version_unique" ON "payroll_rules" USING btree ("organization_id","kind",coalesce("state", ''),"effective_from");