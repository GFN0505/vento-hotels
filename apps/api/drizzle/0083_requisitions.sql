CREATE TYPE "public"."requisition_department" AS ENUM('kitchen', 'bar', 'housekeeping', 'maintenance');--> statement-breakpoint
CREATE TYPE "public"."requisition_status" AS ENUM('draft', 'submitted', 'approved', 'issued', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."stock_transfer_status" AS ENUM('sent', 'received', 'cancelled');--> statement-breakpoint
ALTER TYPE "public"."journal_source" ADD VALUE 'stock_issue';--> statement-breakpoint
ALTER TYPE "public"."journal_source" ADD VALUE 'stock_transfer';--> statement-breakpoint
ALTER TYPE "public"."stock_movement_kind" ADD VALUE 'issue';--> statement-breakpoint
ALTER TYPE "public"."stock_movement_kind" ADD VALUE 'transfer_out';--> statement-breakpoint
ALTER TYPE "public"."stock_movement_kind" ADD VALUE 'transfer_in';--> statement-breakpoint
CREATE TABLE "requisition_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"requisition_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"store_item_id" uuid NOT NULL,
	"item_name" text NOT NULL,
	"category" "stock_category" NOT NULL,
	"issue_unit" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "requisition_lines_item_unique" UNIQUE("requisition_id","store_item_id"),
	CONSTRAINT "requisition_lines_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "requisition_lines_quantity" CHECK ("requisition_lines"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "requisitions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"number" text,
	"status" "requisition_status" DEFAULT 'draft' NOT NULL,
	"department" "requisition_department" NOT NULL,
	"request_date" date NOT NULL,
	"note" text,
	"raised_by_member_id" uuid NOT NULL,
	"raised_by_name" text NOT NULL,
	"approved_by_member_id" uuid,
	"approved_by_name" text,
	"approved_at" timestamp with time zone,
	"declined_by_name" text,
	"decline_comment" text,
	"cancelled_at" timestamp with time zone,
	"cancelled_by_name" text,
	"cancel_reason" text,
	"nothing_more" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "requisitions_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "requisitions_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "requisitions_numbered" CHECK ("requisitions"."status" in ('draft', 'cancelled') or "requisitions"."number" is not null),
	CONSTRAINT "requisitions_approved" CHECK ("requisitions"."status" not in ('approved', 'issued') or "requisitions"."approved_by_member_id" is not null),
	CONSTRAINT "requisitions_cancelled" CHECK (("requisitions"."status" = 'cancelled') = ("requisitions"."cancelled_at" is not null and "requisitions"."cancel_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "stock_issue_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"requisition_line_id" uuid NOT NULL,
	"store_item_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"item_name" text NOT NULL,
	"category" "stock_category" NOT NULL,
	"issue_unit" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"unit_cost" numeric(14, 4) NOT NULL,
	"value" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_issue_lines_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "stock_issue_lines_line_unique" UNIQUE("issue_id","requisition_line_id"),
	CONSTRAINT "stock_issue_lines_quantity" CHECK ("stock_issue_lines"."quantity" > 0),
	CONSTRAINT "stock_issue_lines_value" CHECK ("stock_issue_lines"."unit_cost" >= 0 and "stock_issue_lines"."value" >= 0),
	CONSTRAINT "stock_issue_lines_naira" CHECK ("stock_issue_lines"."currency" = 'NGN')
);
--> statement-breakpoint
CREATE TABLE "stock_issues" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"requisition_id" uuid NOT NULL,
	"department" "requisition_department" NOT NULL,
	"business_date" date NOT NULL,
	"value" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"nothing_more" boolean DEFAULT false NOT NULL,
	"issued_by_member_id" uuid NOT NULL,
	"issued_by_name" text NOT NULL,
	"device_id" uuid,
	"journal_id" uuid,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_issues_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "stock_issues_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "stock_issues_naira" CHECK ("stock_issues"."currency" = 'NGN'),
	CONSTRAINT "stock_issues_value" CHECK ("stock_issues"."value" >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_transfer_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"store_item_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"item_name" text NOT NULL,
	"category" "stock_category" NOT NULL,
	"issue_unit" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"unit_cost" numeric(14, 4) NOT NULL,
	"value" numeric(14, 2) NOT NULL,
	"received" numeric(14, 3),
	"received_value" numeric(14, 2),
	"to_store_item_id" uuid,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_transfer_lines_item_unique" UNIQUE("transfer_id","store_item_id"),
	CONSTRAINT "stock_transfer_lines_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "stock_transfer_lines_quantity" CHECK ("stock_transfer_lines"."quantity" > 0),
	CONSTRAINT "stock_transfer_lines_value" CHECK ("stock_transfer_lines"."unit_cost" >= 0 and "stock_transfer_lines"."value" >= 0),
	CONSTRAINT "stock_transfer_lines_received" CHECK (("stock_transfer_lines"."received" is null) = ("stock_transfer_lines"."received_value" is null)
        and ("stock_transfer_lines"."received" is null or ("stock_transfer_lines"."received" >= 0 and "stock_transfer_lines"."received" <= "stock_transfer_lines"."quantity"))),
	CONSTRAINT "stock_transfer_lines_naira" CHECK ("stock_transfer_lines"."currency" = 'NGN')
);
--> statement-breakpoint
CREATE TABLE "stock_transfers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"to_property_id" uuid NOT NULL,
	"to_store_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"number" text NOT NULL,
	"status" "stock_transfer_status" DEFAULT 'sent' NOT NULL,
	"sent_date" date NOT NULL,
	"sent_business_date" date NOT NULL,
	"note" text,
	"sent_value" numeric(14, 2) NOT NULL,
	"received_value" numeric(14, 2),
	"short_value" numeric(14, 2),
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"sent_by_member_id" uuid NOT NULL,
	"sent_by_name" text NOT NULL,
	"sent_device_id" uuid,
	"send_journal_id" uuid,
	"received_at" timestamp with time zone,
	"received_by_member_id" uuid,
	"received_by_name" text,
	"received_device_id" uuid,
	"received_business_date" date,
	"receive_reason" text,
	"receive_journal_id" uuid,
	"receive_idempotency_key" uuid,
	"cancelled_at" timestamp with time zone,
	"cancelled_by_name" text,
	"cancel_reason" text,
	"cancel_journal_id" uuid,
	"idempotency_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_transfers_organization_id_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "stock_transfers_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "stock_transfers_receive_idempotency_unique" UNIQUE("organization_id","receive_idempotency_key"),
	CONSTRAINT "stock_transfers_number_unique" UNIQUE("property_id","number"),
	CONSTRAINT "stock_transfers_naira" CHECK ("stock_transfers"."currency" = 'NGN'),
	CONSTRAINT "stock_transfers_two_stores" CHECK ("stock_transfers"."store_id" <> "stock_transfers"."to_store_id"),
	CONSTRAINT "stock_transfers_received" CHECK (("stock_transfers"."status" = 'received') = ("stock_transfers"."received_at" is not null and "stock_transfers"."received_value" is not null and "stock_transfers"."short_value" is not null and "stock_transfers"."received_business_date" is not null)),
	CONSTRAINT "stock_transfers_cancelled" CHECK (("stock_transfers"."status" = 'cancelled') = ("stock_transfers"."cancelled_at" is not null and "stock_transfers"."cancel_reason" is not null))
);
--> statement-breakpoint
ALTER TABLE "procurement_counters" DROP CONSTRAINT "procurement_counters_kind";--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "stock_issue_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "transfer_id" uuid;--> statement-breakpoint
ALTER TABLE "requisition_lines" ADD CONSTRAINT "requisition_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requisition_lines" ADD CONSTRAINT "requisition_lines_requisition_fk" FOREIGN KEY ("organization_id","requisition_id") REFERENCES "public"."requisitions"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requisition_lines" ADD CONSTRAINT "requisition_lines_store_item_fk" FOREIGN KEY ("organization_id","store_item_id") REFERENCES "public"."store_items"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requisitions" ADD CONSTRAINT "requisitions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requisitions" ADD CONSTRAINT "requisitions_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requisitions" ADD CONSTRAINT "requisitions_store_fk" FOREIGN KEY ("property_id","store_id") REFERENCES "public"."stores"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_issue_lines" ADD CONSTRAINT "stock_issue_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_issue_lines" ADD CONSTRAINT "stock_issue_lines_issue_fk" FOREIGN KEY ("organization_id","issue_id") REFERENCES "public"."stock_issues"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_issue_lines" ADD CONSTRAINT "stock_issue_lines_requisition_line_fk" FOREIGN KEY ("organization_id","requisition_line_id") REFERENCES "public"."requisition_lines"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_issue_lines" ADD CONSTRAINT "stock_issue_lines_store_item_fk" FOREIGN KEY ("organization_id","store_item_id") REFERENCES "public"."store_items"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_issues" ADD CONSTRAINT "stock_issues_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_issues" ADD CONSTRAINT "stock_issues_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_issues" ADD CONSTRAINT "stock_issues_requisition_fk" FOREIGN KEY ("organization_id","requisition_id") REFERENCES "public"."requisitions"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_issues" ADD CONSTRAINT "stock_issues_store_fk" FOREIGN KEY ("property_id","store_id") REFERENCES "public"."stores"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_issues" ADD CONSTRAINT "stock_issues_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_issues" ADD CONSTRAINT "stock_issues_journal_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."ledger_journals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_transfer_fk" FOREIGN KEY ("organization_id","transfer_id") REFERENCES "public"."stock_transfers"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_store_item_fk" FOREIGN KEY ("organization_id","store_item_id") REFERENCES "public"."store_items"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_to_store_item_fk" FOREIGN KEY ("organization_id","to_store_item_id") REFERENCES "public"."store_items"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_item_fk" FOREIGN KEY ("organization_id","item_id") REFERENCES "public"."stock_items"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_to_property_fk" FOREIGN KEY ("organization_id","to_property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_store_fk" FOREIGN KEY ("property_id","store_id") REFERENCES "public"."stores"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_to_store_fk" FOREIGN KEY ("to_property_id","to_store_id") REFERENCES "public"."stores"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_send_journal_fk" FOREIGN KEY ("send_journal_id") REFERENCES "public"."ledger_journals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_receive_journal_fk" FOREIGN KEY ("receive_journal_id") REFERENCES "public"."ledger_journals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_cancel_journal_fk" FOREIGN KEY ("cancel_journal_id") REFERENCES "public"."ledger_journals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "requisition_lines_organization_id_index" ON "requisition_lines" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "requisition_lines_requisition_id_index" ON "requisition_lines" USING btree ("requisition_id");--> statement-breakpoint
CREATE INDEX "requisition_lines_store_item_id_index" ON "requisition_lines" USING btree ("store_item_id");--> statement-breakpoint
CREATE INDEX "requisitions_organization_id_property_id_status_index" ON "requisitions" USING btree ("organization_id","property_id","status");--> statement-breakpoint
CREATE INDEX "requisitions_store_id_index" ON "requisitions" USING btree ("store_id");--> statement-breakpoint
CREATE UNIQUE INDEX "requisitions_number_unique" ON "requisitions" USING btree ("property_id","number") WHERE "requisitions"."number" is not null;--> statement-breakpoint
CREATE INDEX "stock_issue_lines_organization_id_index" ON "stock_issue_lines" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "stock_issue_lines_issue_id_index" ON "stock_issue_lines" USING btree ("issue_id");--> statement-breakpoint
CREATE INDEX "stock_issue_lines_requisition_line_id_index" ON "stock_issue_lines" USING btree ("requisition_line_id");--> statement-breakpoint
CREATE INDEX "stock_issues_organization_id_property_id_business_date_index" ON "stock_issues" USING btree ("organization_id","property_id","business_date");--> statement-breakpoint
CREATE INDEX "stock_issues_requisition_id_index" ON "stock_issues" USING btree ("requisition_id");--> statement-breakpoint
CREATE INDEX "stock_issues_store_id_index" ON "stock_issues" USING btree ("store_id");--> statement-breakpoint
CREATE INDEX "stock_transfer_lines_organization_id_index" ON "stock_transfer_lines" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "stock_transfer_lines_transfer_id_index" ON "stock_transfer_lines" USING btree ("transfer_id");--> statement-breakpoint
CREATE INDEX "stock_transfer_lines_store_item_id_index" ON "stock_transfer_lines" USING btree ("store_item_id");--> statement-breakpoint
CREATE INDEX "stock_transfer_lines_to_store_item_id_index" ON "stock_transfer_lines" USING btree ("to_store_item_id");--> statement-breakpoint
CREATE INDEX "stock_transfers_organization_id_property_id_status_index" ON "stock_transfers" USING btree ("organization_id","property_id","status");--> statement-breakpoint
CREATE INDEX "stock_transfers_organization_id_to_property_id_status_index" ON "stock_transfers" USING btree ("organization_id","to_property_id","status");--> statement-breakpoint
CREATE INDEX "stock_transfers_store_id_index" ON "stock_transfers" USING btree ("store_id");--> statement-breakpoint
CREATE INDEX "stock_transfers_to_store_id_index" ON "stock_transfers" USING btree ("to_store_id");--> statement-breakpoint
CREATE INDEX "stock_movements_stock_issue_id_index" ON "stock_movements" USING btree ("stock_issue_id");--> statement-breakpoint
CREATE INDEX "stock_movements_transfer_id_index" ON "stock_movements" USING btree ("transfer_id");--> statement-breakpoint
ALTER TABLE "procurement_counters" ADD CONSTRAINT "procurement_counters_kind" CHECK ("procurement_counters"."kind" in ('purchase_order', 'goods_receipt', 'requisition', 'transfer'));--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_issue" CHECK (("stock_movements"."kind"::text = 'issue') = ("stock_movements"."stock_issue_id" is not null));--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_transfer" CHECK (("stock_movements"."kind"::text in ('transfer_out', 'transfer_in')) = ("stock_movements"."transfer_id" is not null));--> statement-breakpoint
-- An issue and its lines are never changed or deleted: stock handed over is returned by a count.
CREATE TRIGGER stock_issues_append_only BEFORE UPDATE OR DELETE ON "stock_issues"
  FOR EACH ROW EXECUTE FUNCTION vento_forbid_update_delete();--> statement-breakpoint
CREATE TRIGGER stock_issue_lines_append_only BEFORE UPDATE OR DELETE ON "stock_issue_lines"
  FOR EACH ROW EXECUTE FUNCTION vento_forbid_update_delete();--> statement-breakpoint
-- Hand-written, not in the schema files (which would import each other): the issue and transfer a
-- movement points at, within the organization.
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_stock_issue_fk" FOREIGN KEY ("organization_id","stock_issue_id") REFERENCES "public"."stock_issues"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_transfer_fk" FOREIGN KEY ("organization_id","transfer_id") REFERENCES "public"."stock_transfers"("organization_id","id") ON DELETE restrict ON UPDATE no action;
