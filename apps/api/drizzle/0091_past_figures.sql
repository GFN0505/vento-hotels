ALTER TYPE "public"."import_kind" ADD VALUE 'past_figures';--> statement-breakpoint
CREATE TABLE "past_figures" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"rooms_available" integer NOT NULL,
	"rooms_occupied" integer NOT NULL,
	"room_revenue" numeric(14, 2) NOT NULL,
	"food_drink_revenue" numeric(14, 2) NOT NULL,
	"other_revenue" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"import_job_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "past_figures_one_per_date" UNIQUE("property_id","business_date"),
	CONSTRAINT "past_figures_currency" CHECK ("past_figures"."currency" = 'NGN'),
	CONSTRAINT "past_figures_rooms" CHECK ("past_figures"."rooms_available" >= 0 and "past_figures"."rooms_occupied" >= 0 and "past_figures"."rooms_occupied" <= "past_figures"."rooms_available"),
	CONSTRAINT "past_figures_amounts" CHECK ("past_figures"."room_revenue" >= 0 and "past_figures"."food_drink_revenue" >= 0 and "past_figures"."other_revenue" >= 0)
);
--> statement-breakpoint
ALTER TABLE "past_figures" ADD CONSTRAINT "past_figures_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "past_figures" ADD CONSTRAINT "past_figures_import_job_id_import_jobs_id_fk" FOREIGN KEY ("import_job_id") REFERENCES "public"."import_jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "past_figures" ADD CONSTRAINT "past_figures_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "past_figures_organization_id_property_id_business_date_index" ON "past_figures" USING btree ("organization_id","property_id","business_date");--> statement-breakpoint
CREATE INDEX "past_figures_import_job_id_index" ON "past_figures" USING btree ("import_job_id");