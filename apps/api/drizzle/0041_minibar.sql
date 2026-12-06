CREATE TYPE "public"."late_charge_status" AS ENUM('open', 'collected', 'written_off');--> statement-breakpoint
CREATE TABLE "late_charges" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"source" text DEFAULT 'minibar' NOT NULL,
	"stay_id" uuid NOT NULL,
	"folio_id" uuid,
	"room_id" uuid NOT NULL,
	"room_number" text NOT NULL,
	"reservation_number" text NOT NULL,
	"guest_name" text NOT NULL,
	"lines" jsonb NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"business_date" date NOT NULL,
	"by_member_id" uuid NOT NULL,
	"by_name" text NOT NULL,
	"device_id" uuid,
	"idempotency_key" uuid NOT NULL,
	"status" "late_charge_status" DEFAULT 'open' NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by_member_id" uuid,
	"resolved_by_name" text,
	"resolution_note" text,
	"resolution_reference" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "late_charges_organization_id_idempotency_key_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "late_charges_source" CHECK ("late_charges"."source" = 'minibar'),
	CONSTRAINT "late_charges_reference" CHECK ("late_charges"."status" <> 'collected' or coalesce(char_length("late_charges"."resolution_reference"), 0) between 3 and 60),
	CONSTRAINT "late_charges_total" CHECK ("late_charges"."total" > 0),
	CONSTRAINT "late_charges_currency" CHECK ("late_charges"."currency" = 'NGN'),
	CONSTRAINT "late_charges_resolved" CHECK (("late_charges"."status" = 'open') = ("late_charges"."resolved_at" is null and "late_charges"."resolved_by_member_id" is null and "late_charges"."resolution_note" is null))
);
--> statement-breakpoint
CREATE TABLE "minibar_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"name" text NOT NULL,
	"price" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"tax_category" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "minibar_items_name" CHECK (char_length("minibar_items"."name") between 2 and 40),
	CONSTRAINT "minibar_items_price" CHECK ("minibar_items"."price" > 0),
	CONSTRAINT "minibar_items_currency" CHECK ("minibar_items"."currency" = 'NGN'),
	CONSTRAINT "minibar_items_category" CHECK ("minibar_items"."tax_category" in ('beverage', 'food'))
);
--> statement-breakpoint
ALTER TABLE "late_charges" ADD CONSTRAINT "late_charges_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "late_charges" ADD CONSTRAINT "late_charges_by_member_id_members_id_fk" FOREIGN KEY ("by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "late_charges" ADD CONSTRAINT "late_charges_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "late_charges" ADD CONSTRAINT "late_charges_resolved_by_member_id_members_id_fk" FOREIGN KEY ("resolved_by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "late_charges" ADD CONSTRAINT "late_charges_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "late_charges" ADD CONSTRAINT "late_charges_stay_fk" FOREIGN KEY ("property_id","stay_id") REFERENCES "public"."stays"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "late_charges" ADD CONSTRAINT "late_charges_folio_fk" FOREIGN KEY ("property_id","folio_id") REFERENCES "public"."folios"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "late_charges" ADD CONSTRAINT "late_charges_room_fk" FOREIGN KEY ("property_id","room_id") REFERENCES "public"."rooms"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "minibar_items" ADD CONSTRAINT "minibar_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "minibar_items" ADD CONSTRAINT "minibar_items_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "late_charges_organization_id_property_id_status_index" ON "late_charges" USING btree ("organization_id","property_id","status");--> statement-breakpoint
CREATE INDEX "late_charges_stay_id_index" ON "late_charges" USING btree ("stay_id");--> statement-breakpoint
CREATE INDEX "minibar_items_organization_id_property_id_index" ON "minibar_items" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "minibar_items_name_unique" ON "minibar_items" USING btree ("property_id",lower("name")) WHERE "minibar_items"."archived_at" is null;