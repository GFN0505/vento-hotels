CREATE TYPE "public"."purchase_order_status" AS ENUM('draft', 'pending_approval', 'approved', 'sent', 'partially_received', 'received', 'closed', 'cancelled');--> statement-breakpoint
ALTER TYPE "public"."approval_kind" ADD VALUE 'purchase_order';--> statement-breakpoint
ALTER TYPE "public"."journal_source" ADD VALUE 'goods_receipt';--> statement-breakpoint
ALTER TYPE "public"."ledger_mapping_kind" ADD VALUE 'grni';--> statement-breakpoint
ALTER TYPE "public"."stock_movement_kind" ADD VALUE 'receipt';--> statement-breakpoint
CREATE TABLE "goods_receipt_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"order_line_id" uuid NOT NULL,
	"store_item_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"item_name" text NOT NULL,
	"category" "stock_category" NOT NULL,
	"purchase_unit" text NOT NULL,
	"issue_unit" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"issue_quantity" numeric(14, 3) NOT NULL,
	"price" numeric(14, 2) NOT NULL,
	"value" numeric(14, 2) NOT NULL,
	"on_hand_before" numeric(14, 3) NOT NULL,
	"average_before" numeric(14, 4) NOT NULL,
	"average_after" numeric(14, 4) NOT NULL,
	"revaluation" numeric(14, 2) DEFAULT '0' NOT NULL,
	"over" boolean DEFAULT false NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goods_receipt_lines_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "goods_receipt_lines_line_unique" UNIQUE("receipt_id","order_line_id"),
	CONSTRAINT "goods_receipt_lines_quantity" CHECK ("goods_receipt_lines"."quantity" > 0 and "goods_receipt_lines"."issue_quantity" > 0),
	CONSTRAINT "goods_receipt_lines_value" CHECK ("goods_receipt_lines"."price" >= 0 and "goods_receipt_lines"."value" >= 0),
	CONSTRAINT "goods_receipt_lines_naira" CHECK ("goods_receipt_lines"."currency" = 'NGN')
);
--> statement-breakpoint
CREATE TABLE "goods_receipts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"number" text NOT NULL,
	"business_date" date NOT NULL,
	"value" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"delivery_note" text,
	"photo_key" text NOT NULL,
	"photo_content_type" text NOT NULL,
	"over_reason" text,
	"received_by_member_id" uuid NOT NULL,
	"received_by_name" text NOT NULL,
	"device_id" uuid,
	"journal_id" uuid,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goods_receipts_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "goods_receipts_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "goods_receipts_number_unique" UNIQUE("property_id","number"),
	CONSTRAINT "goods_receipts_naira" CHECK ("goods_receipts"."currency" = 'NGN'),
	CONSTRAINT "goods_receipts_value" CHECK ("goods_receipts"."value" >= 0)
);
--> statement-breakpoint
CREATE TABLE "procurement_counters" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"next_number" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "procurement_counters_unique" UNIQUE("property_id","kind"),
	CONSTRAINT "procurement_counters_kind" CHECK ("procurement_counters"."kind" in ('purchase_order', 'goods_receipt'))
);
--> statement-breakpoint
CREATE TABLE "purchase_order_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"store_item_id" uuid NOT NULL,
	"item_name" text NOT NULL,
	"category" "stock_category" NOT NULL,
	"purchase_unit" text NOT NULL,
	"issue_unit" text NOT NULL,
	"per_purchase" numeric(14, 3) NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"price" numeric(14, 2) NOT NULL,
	"value" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_lines_item_unique" UNIQUE("order_id","store_item_id"),
	CONSTRAINT "purchase_order_lines_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "purchase_order_lines_quantity" CHECK ("purchase_order_lines"."quantity" > 0 and "purchase_order_lines"."per_purchase" > 0),
	CONSTRAINT "purchase_order_lines_price" CHECK ("purchase_order_lines"."price" >= 0 and "purchase_order_lines"."value" >= 0),
	CONSTRAINT "purchase_order_lines_naira" CHECK ("purchase_order_lines"."currency" = 'NGN')
);
--> statement-breakpoint
CREATE TABLE "purchase_orders" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"number" text,
	"status" "purchase_order_status" DEFAULT 'draft' NOT NULL,
	"order_date" date NOT NULL,
	"expected_date" date,
	"note" text,
	"total" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"raised_by_member_id" uuid NOT NULL,
	"raised_by_name" text NOT NULL,
	"approval_id" uuid,
	"approver_member_id" uuid,
	"approver_name" text,
	"approved_at" timestamp with time zone,
	"declined_by_name" text,
	"decline_comment" text,
	"sent_at" timestamp with time zone,
	"sent_method" text,
	"sent_by_name" text,
	"cancelled_at" timestamp with time zone,
	"cancelled_by_name" text,
	"cancel_reason" text,
	"closed_at" timestamp with time zone,
	"closed_by_name" text,
	"close_reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_orders_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "purchase_orders_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "purchase_orders_naira" CHECK ("purchase_orders"."currency" = 'NGN'),
	CONSTRAINT "purchase_orders_total" CHECK ("purchase_orders"."total" >= 0),
	CONSTRAINT "purchase_orders_sent_method" CHECK ("purchase_orders"."sent_method" is null or "purchase_orders"."sent_method" in ('email', 'print')),
	CONSTRAINT "purchase_orders_numbered" CHECK ("purchase_orders"."status" in ('draft', 'cancelled') or "purchase_orders"."number" is not null),
	CONSTRAINT "purchase_orders_cancelled" CHECK (("purchase_orders"."status" = 'cancelled') = ("purchase_orders"."cancelled_at" is not null and "purchase_orders"."cancel_reason" is not null)),
	CONSTRAINT "purchase_orders_closed" CHECK (("purchase_orders"."status" = 'closed') = ("purchase_orders"."closed_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "bill_lines" ADD COLUMN "goods_receipt_line_id" uuid;--> statement-breakpoint
ALTER TABLE "bills" ADD COLUMN "goods_receipt_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "goods_receipt_id" uuid;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_receipt_fk" FOREIGN KEY ("organization_id","receipt_id") REFERENCES "public"."goods_receipts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_order_line_fk" FOREIGN KEY ("organization_id","order_line_id") REFERENCES "public"."purchase_order_lines"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_order_fk" FOREIGN KEY ("organization_id","order_id") REFERENCES "public"."purchase_orders"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_store_fk" FOREIGN KEY ("property_id","store_id") REFERENCES "public"."stores"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_supplier_fk" FOREIGN KEY ("organization_id","supplier_id") REFERENCES "public"."suppliers"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_journal_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."ledger_journals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_store_item_fk" FOREIGN KEY ("organization_id","store_item_id") REFERENCES "public"."store_items"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_counters" ADD CONSTRAINT "procurement_counters_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_counters" ADD CONSTRAINT "procurement_counters_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_order_fk" FOREIGN KEY ("organization_id","order_id") REFERENCES "public"."purchase_orders"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_store_item_fk" FOREIGN KEY ("organization_id","store_item_id") REFERENCES "public"."store_items"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_store_fk" FOREIGN KEY ("property_id","store_id") REFERENCES "public"."stores"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_fk" FOREIGN KEY ("organization_id","supplier_id") REFERENCES "public"."suppliers"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "goods_receipt_lines_organization_id_index" ON "goods_receipt_lines" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "goods_receipt_lines_receipt_id_index" ON "goods_receipt_lines" USING btree ("receipt_id");--> statement-breakpoint
CREATE INDEX "goods_receipt_lines_order_line_id_index" ON "goods_receipt_lines" USING btree ("order_line_id");--> statement-breakpoint
CREATE INDEX "goods_receipts_organization_id_property_id_business_date_index" ON "goods_receipts" USING btree ("organization_id","property_id","business_date");--> statement-breakpoint
CREATE INDEX "goods_receipts_order_id_index" ON "goods_receipts" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "goods_receipts_supplier_id_index" ON "goods_receipts" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "procurement_counters_organization_id_index" ON "procurement_counters" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "purchase_order_lines_organization_id_index" ON "purchase_order_lines" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "purchase_order_lines_order_id_index" ON "purchase_order_lines" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "purchase_order_lines_store_item_id_index" ON "purchase_order_lines" USING btree ("store_item_id");--> statement-breakpoint
CREATE INDEX "purchase_orders_organization_id_property_id_status_index" ON "purchase_orders" USING btree ("organization_id","property_id","status");--> statement-breakpoint
CREATE INDEX "purchase_orders_store_id_index" ON "purchase_orders" USING btree ("store_id");--> statement-breakpoint
CREATE INDEX "purchase_orders_supplier_id_index" ON "purchase_orders" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "purchase_orders_approval_id_index" ON "purchase_orders" USING btree ("approval_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_orders_number_unique" ON "purchase_orders" USING btree ("property_id","number") WHERE "purchase_orders"."number" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "bills_one_per_receipt" ON "bills" USING btree ("goods_receipt_id") WHERE "bills"."goods_receipt_id" is not null and "bills"."status" <> 'void';--> statement-breakpoint
CREATE INDEX "stock_movements_goods_receipt_id_index" ON "stock_movements" USING btree ("goods_receipt_id");--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_receipt" CHECK (("stock_movements"."kind"::text = 'receipt') = ("stock_movements"."goods_receipt_id" is not null));--> statement-breakpoint
-- A goods received note and its lines are never changed or deleted (corrections are counts, and
-- bills carry the price differences).
CREATE TRIGGER goods_receipts_append_only BEFORE UPDATE OR DELETE ON "goods_receipts"
  FOR EACH ROW EXECUTE FUNCTION vento_forbid_update_delete();--> statement-breakpoint
CREATE TRIGGER goods_receipt_lines_append_only BEFORE UPDATE OR DELETE ON "goods_receipt_lines"
  FOR EACH ROW EXECUTE FUNCTION vento_forbid_update_delete();;--> statement-breakpoint
-- Hand-written, not in the schema files (which would import each other): the receipt a bill, a bill
-- line and a receipt movement point at, within the organization.
ALTER TABLE "bills" ADD CONSTRAINT "bills_goods_receipt_fk" FOREIGN KEY ("organization_id","goods_receipt_id") REFERENCES "public"."goods_receipts"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_lines" ADD CONSTRAINT "bill_lines_goods_receipt_line_fk" FOREIGN KEY ("organization_id","goods_receipt_line_id") REFERENCES "public"."goods_receipt_lines"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_goods_receipt_fk" FOREIGN KEY ("organization_id","goods_receipt_id") REFERENCES "public"."goods_receipts"("organization_id","id") ON DELETE restrict ON UPDATE no action;
