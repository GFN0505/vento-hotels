CREATE TYPE "public"."stock_category" AS ENUM('food', 'beverage', 'guest_supplies', 'cleaning', 'engineering', 'fuel');--> statement-breakpoint
CREATE TYPE "public"."stock_count_status" AS ENUM('pending_approval', 'posted', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."stock_movement_kind" AS ENUM('opening', 'count');--> statement-breakpoint
CREATE TYPE "public"."store_kind" AS ENUM('main', 'kitchen', 'bar', 'housekeeping', 'engineering', 'fuel');--> statement-breakpoint
ALTER TYPE "public"."approval_kind" ADD VALUE 'stock_count';--> statement-breakpoint
ALTER TYPE "public"."journal_source" ADD VALUE 'stock_count';--> statement-breakpoint
ALTER TYPE "public"."ledger_mapping_kind" ADD VALUE 'stock';--> statement-breakpoint
ALTER TYPE "public"."ledger_mapping_kind" ADD VALUE 'stock_cost';--> statement-breakpoint
ALTER TYPE "public"."import_kind" ADD VALUE 'stock_items';--> statement-breakpoint
CREATE TABLE "stock_count_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"count_id" uuid NOT NULL,
	"store_item_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"item_name" text NOT NULL,
	"issue_unit" text NOT NULL,
	"category" "stock_category" NOT NULL,
	"counted" numeric(14, 3),
	"expected" numeric(14, 3),
	"difference" numeric(14, 3),
	"unit_cost" numeric(14, 4),
	"value" numeric(14, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_count_lines_item_unique" UNIQUE("count_id","store_item_id"),
	CONSTRAINT "stock_count_lines_counted" CHECK (("stock_count_lines"."counted" is null) = ("stock_count_lines"."expected" is null)
        and ("stock_count_lines"."counted" is null) = ("stock_count_lines"."difference" is null)
        and ("stock_count_lines"."counted" is null) = ("stock_count_lines"."value" is null)
        and ("stock_count_lines"."counted" is null or "stock_count_lines"."counted" >= 0))
);
--> statement-breakpoint
CREATE TABLE "stock_counts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"status" "stock_count_status" NOT NULL,
	"business_date" date NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"limit_value" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"submitted_by_member_id" uuid NOT NULL,
	"submitted_by_name" text NOT NULL,
	"device_id" uuid,
	"approval_id" uuid,
	"approver_member_id" uuid,
	"approver_name" text,
	"posted_at" timestamp with time zone,
	"posted_business_date" date,
	"journal_id" uuid,
	"cancelled_at" timestamp with time zone,
	"cancelled_by_name" text,
	"cancel_reason" text,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_counts_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "stock_counts_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "stock_counts_naira" CHECK ("stock_counts"."currency" = 'NGN'),
	CONSTRAINT "stock_counts_posted" CHECK (("stock_counts"."status" = 'posted') = ("stock_counts"."posted_at" is not null and "stock_counts"."posted_business_date" is not null)),
	CONSTRAINT "stock_counts_cancelled" CHECK (("stock_counts"."status" = 'cancelled') = ("stock_counts"."cancelled_at" is not null and "stock_counts"."cancel_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "stock_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"category" "stock_category" NOT NULL,
	"purchase_unit" text NOT NULL,
	"issue_unit" text NOT NULL,
	"per_purchase" numeric(14, 3) NOT NULL,
	"archived_at" timestamp with time zone,
	"archive_reason" text,
	"import_job_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_items_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "stock_items_name" CHECK (char_length("stock_items"."name") between 2 and 80),
	CONSTRAINT "stock_items_per_purchase" CHECK ("stock_items"."per_purchase" > 0)
);
--> statement-breakpoint
CREATE TABLE "stock_movements" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"store_item_id" uuid NOT NULL,
	"kind" "stock_movement_kind" NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"unit_cost" numeric(14, 4) NOT NULL,
	"value" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"business_date" date NOT NULL,
	"count_id" uuid,
	"reverses_id" uuid,
	"import_job_id" uuid,
	"by_member_id" uuid,
	"by_name" text NOT NULL,
	"device_id" uuid,
	"idempotency_key" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_movements_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "stock_movements_naira" CHECK ("stock_movements"."currency" = 'NGN'),
	CONSTRAINT "stock_movements_count" CHECK (("stock_movements"."kind" = 'count') = ("stock_movements"."count_id" is not null)),
	CONSTRAINT "stock_movements_cost" CHECK ("stock_movements"."unit_cost" >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_settings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"count_limit" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_settings_limit" CHECK ("stock_settings"."count_limit" >= 0)
);
--> statement-breakpoint
CREATE TABLE "store_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"par_level" numeric(14, 3) DEFAULT '0' NOT NULL,
	"reorder_level" numeric(14, 3) DEFAULT '0' NOT NULL,
	"average_cost" numeric(14, 4) DEFAULT '0' NOT NULL,
	"removed_at" timestamp with time zone,
	"import_job_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_items_store_item_unique" UNIQUE("store_id","item_id"),
	CONSTRAINT "store_items_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "store_items_levels" CHECK ("store_items"."par_level" >= 0 and "store_items"."reorder_level" >= 0 and "store_items"."reorder_level" <= "store_items"."par_level"),
	CONSTRAINT "store_items_average_cost" CHECK ("store_items"."average_cost" >= 0)
);
--> statement-breakpoint
CREATE TABLE "stores" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"kind" "store_kind" NOT NULL,
	"name" text NOT NULL,
	"archived_at" timestamp with time zone,
	"archive_reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stores_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "stores_property_id_id_unique" UNIQUE("property_id","id"),
	CONSTRAINT "stores_name" CHECK (char_length("stores"."name") between 2 and 60)
);
--> statement-breakpoint
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_count_fk" FOREIGN KEY ("organization_id","count_id") REFERENCES "public"."stock_counts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_store_item_fk" FOREIGN KEY ("organization_id","store_item_id") REFERENCES "public"."store_items"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_store_fk" FOREIGN KEY ("property_id","store_id") REFERENCES "public"."stores"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_journal_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."ledger_journals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_reverses_id_stock_movements_id_fk" FOREIGN KEY ("reverses_id") REFERENCES "public"."stock_movements"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_store_item_fk" FOREIGN KEY ("organization_id","store_item_id") REFERENCES "public"."store_items"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_count_fk" FOREIGN KEY ("organization_id","count_id") REFERENCES "public"."stock_counts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_settings" ADD CONSTRAINT "stock_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_settings" ADD CONSTRAINT "stock_settings_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_items" ADD CONSTRAINT "store_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_items" ADD CONSTRAINT "store_items_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_items" ADD CONSTRAINT "store_items_store_fk" FOREIGN KEY ("property_id","store_id") REFERENCES "public"."stores"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_items" ADD CONSTRAINT "store_items_item_fk" FOREIGN KEY ("organization_id","item_id") REFERENCES "public"."stock_items"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stores" ADD CONSTRAINT "stores_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stores" ADD CONSTRAINT "stores_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_count_lines_organization_id_index" ON "stock_count_lines" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "stock_count_lines_count_id_index" ON "stock_count_lines" USING btree ("count_id");--> statement-breakpoint
CREATE INDEX "stock_count_lines_store_item_id_index" ON "stock_count_lines" USING btree ("store_item_id");--> statement-breakpoint
CREATE INDEX "stock_counts_organization_id_property_id_business_date_index" ON "stock_counts" USING btree ("organization_id","property_id","business_date");--> statement-breakpoint
CREATE INDEX "stock_counts_store_id_index" ON "stock_counts" USING btree ("store_id");--> statement-breakpoint
CREATE INDEX "stock_counts_approval_id_index" ON "stock_counts" USING btree ("approval_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_counts_one_waiting" ON "stock_counts" USING btree ("store_id") WHERE "stock_counts"."status" = 'pending_approval';--> statement-breakpoint
CREATE INDEX "stock_items_organization_id_index" ON "stock_items" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "stock_items_import_job_id_index" ON "stock_items" USING btree ("import_job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_items_active_name_unique" ON "stock_items" USING btree ("organization_id",lower("name")) WHERE "stock_items"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "stock_movements_organization_id_property_id_business_date_index" ON "stock_movements" USING btree ("organization_id","property_id","business_date");--> statement-breakpoint
CREATE INDEX "stock_movements_store_item_id_index" ON "stock_movements" USING btree ("store_item_id");--> statement-breakpoint
CREATE INDEX "stock_movements_store_id_index" ON "stock_movements" USING btree ("store_id");--> statement-breakpoint
CREATE INDEX "stock_movements_count_id_index" ON "stock_movements" USING btree ("count_id");--> statement-breakpoint
CREATE INDEX "stock_movements_import_job_id_index" ON "stock_movements" USING btree ("import_job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_movements_reversed_once" ON "stock_movements" USING btree ("reverses_id") WHERE "stock_movements"."reverses_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_settings_property_unique" ON "stock_settings" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "stock_settings_organization_id_index" ON "stock_settings" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "store_items_organization_id_property_id_index" ON "store_items" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "store_items_item_id_index" ON "store_items" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "store_items_import_job_id_index" ON "store_items" USING btree ("import_job_id");--> statement-breakpoint
CREATE INDEX "stores_organization_id_property_id_index" ON "stores" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stores_active_name_unique" ON "stores" USING btree ("property_id",lower("name")) WHERE "stores"."archived_at" is null;--> statement-breakpoint
-- Stock movements and count lines are append-only: a correction is a new reversing movement.
CREATE TRIGGER stock_movements_append_only BEFORE UPDATE OR DELETE ON "stock_movements"
  FOR EACH ROW EXECUTE FUNCTION vento_forbid_update_delete();--> statement-breakpoint
CREATE TRIGGER stock_count_lines_append_only BEFORE UPDATE OR DELETE ON "stock_count_lines"
  FOR EACH ROW EXECUTE FUNCTION vento_forbid_update_delete();
