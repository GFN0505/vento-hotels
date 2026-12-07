-- Take orders and send (Stage 3 brick 2). The two unique keys come first: the new composite
-- foreign keys (a check's table at its outlet, a line's option at its hotel) point at them.
ALTER TABLE "pos_modifier_options" ADD CONSTRAINT "pos_modifier_options_property_id_id_unique" UNIQUE("property_id","id");--> statement-breakpoint
ALTER TABLE "pos_tables" ADD CONSTRAINT "pos_tables_outlet_id_id_unique" UNIQUE("outlet_id","id");--> statement-breakpoint
CREATE TABLE "pos_check_line_modifiers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"line_id" uuid NOT NULL,
	"option_id" uuid NOT NULL,
	"group_name" text NOT NULL,
	"name" text NOT NULL,
	"price" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pos_check_line_modifiers_price" CHECK ("pos_check_line_modifiers"."price" >= 0),
	CONSTRAINT "pos_check_line_modifiers_currency" CHECK ("pos_check_line_modifiers"."currency" = 'NGN')
);
--> statement-breakpoint
CREATE TABLE "pos_check_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"check_id" uuid NOT NULL,
	"seat" integer,
	"item_id" uuid NOT NULL,
	"name" text NOT NULL,
	"station_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price" numeric(14, 2) NOT NULL,
	"line_total" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"note" text,
	"status" text DEFAULT 'new' NOT NULL,
	"added_by_member_id" uuid NOT NULL,
	"added_by_name" text NOT NULL,
	"added_at" timestamp with time zone NOT NULL,
	"device_id" uuid,
	"sent_at" timestamp with time zone,
	"ticket_id" uuid,
	"void_reason" text,
	"void_note" text,
	"voided_at" timestamp with time zone,
	"voided_by_member_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pos_check_lines_property_id_id_unique" UNIQUE("property_id","id"),
	CONSTRAINT "pos_check_lines_seat" CHECK ("pos_check_lines"."seat" is null or "pos_check_lines"."seat" between 1 and 20),
	CONSTRAINT "pos_check_lines_quantity" CHECK ("pos_check_lines"."quantity" between 1 and 50),
	CONSTRAINT "pos_check_lines_note" CHECK ("pos_check_lines"."note" is null or char_length("pos_check_lines"."note") <= 60),
	CONSTRAINT "pos_check_lines_status" CHECK ("pos_check_lines"."status" in ('new', 'sent', 'voided')),
	CONSTRAINT "pos_check_lines_currency" CHECK ("pos_check_lines"."currency" = 'NGN'),
	CONSTRAINT "pos_check_lines_prices" CHECK ("pos_check_lines"."unit_price" > 0 and "pos_check_lines"."line_total" > 0),
	CONSTRAINT "pos_check_lines_sent" CHECK (("pos_check_lines"."status" = 'sent') = ("pos_check_lines"."ticket_id" is not null and "pos_check_lines"."sent_at" is not null)),
	CONSTRAINT "pos_check_lines_voided" CHECK (("pos_check_lines"."status" = 'voided') = ("pos_check_lines"."void_reason" is not null and "pos_check_lines"."voided_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "pos_check_sends" (
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"check_id" uuid NOT NULL,
	"send_key" uuid NOT NULL,
	"lines" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pos_check_sends_check_id_send_key_pk" PRIMARY KEY("check_id","send_key")
);
--> statement-breakpoint
CREATE TABLE "pos_checks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"outlet_id" uuid NOT NULL,
	"table_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"covers" integer NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"server_member_id" uuid NOT NULL,
	"server_name" text NOT NULL,
	"business_date" date NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"opened_by_device_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pos_checks_property_id_id_unique" UNIQUE("property_id","id"),
	CONSTRAINT "pos_checks_number_unique" UNIQUE("property_id","number"),
	CONSTRAINT "pos_checks_covers" CHECK ("pos_checks"."covers" between 1 and 20),
	CONSTRAINT "pos_checks_status" CHECK ("pos_checks"."status" in ('open'))
);
--> statement-breakpoint
CREATE TABLE "pos_counters" (
	"property_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"next_check" integer DEFAULT 1 NOT NULL,
	"next_ticket" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pos_tickets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"check_id" uuid NOT NULL,
	"station_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"send_key" uuid NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	"sent_by_member_id" uuid NOT NULL,
	"sent_by_name" text NOT NULL,
	"device_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pos_tickets_property_id_id_unique" UNIQUE("property_id","id"),
	CONSTRAINT "pos_tickets_number_unique" UNIQUE("property_id","number"),
	CONSTRAINT "pos_tickets_send_unique" UNIQUE("check_id","send_key","station_id"),
	CONSTRAINT "pos_tickets_check_id_id_unique" UNIQUE("check_id","id")
);
--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "home_outlet_id" uuid;--> statement-breakpoint
ALTER TABLE "pos_check_line_modifiers" ADD CONSTRAINT "pos_check_line_modifiers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_line_modifiers" ADD CONSTRAINT "pos_check_line_modifiers_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_line_modifiers" ADD CONSTRAINT "pos_check_line_modifiers_line_fk" FOREIGN KEY ("property_id","line_id") REFERENCES "public"."pos_check_lines"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_line_modifiers" ADD CONSTRAINT "pos_check_line_modifiers_option_fk" FOREIGN KEY ("property_id","option_id") REFERENCES "public"."pos_modifier_options"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD CONSTRAINT "pos_check_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD CONSTRAINT "pos_check_lines_added_by_member_id_members_id_fk" FOREIGN KEY ("added_by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD CONSTRAINT "pos_check_lines_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD CONSTRAINT "pos_check_lines_voided_by_member_id_members_id_fk" FOREIGN KEY ("voided_by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD CONSTRAINT "pos_check_lines_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD CONSTRAINT "pos_check_lines_check_fk" FOREIGN KEY ("property_id","check_id") REFERENCES "public"."pos_checks"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD CONSTRAINT "pos_check_lines_item_fk" FOREIGN KEY ("property_id","item_id") REFERENCES "public"."pos_items"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD CONSTRAINT "pos_check_lines_station_fk" FOREIGN KEY ("property_id","station_id") REFERENCES "public"."pos_stations"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD CONSTRAINT "pos_check_lines_ticket_fk" FOREIGN KEY ("check_id","ticket_id") REFERENCES "public"."pos_tickets"("check_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_sends" ADD CONSTRAINT "pos_check_sends_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_sends" ADD CONSTRAINT "pos_check_sends_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_sends" ADD CONSTRAINT "pos_check_sends_check_fk" FOREIGN KEY ("property_id","check_id") REFERENCES "public"."pos_checks"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_checks" ADD CONSTRAINT "pos_checks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_checks" ADD CONSTRAINT "pos_checks_server_member_id_members_id_fk" FOREIGN KEY ("server_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_checks" ADD CONSTRAINT "pos_checks_opened_by_device_id_devices_id_fk" FOREIGN KEY ("opened_by_device_id") REFERENCES "public"."devices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_checks" ADD CONSTRAINT "pos_checks_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_checks" ADD CONSTRAINT "pos_checks_outlet_fk" FOREIGN KEY ("property_id","outlet_id") REFERENCES "public"."pos_outlets"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_checks" ADD CONSTRAINT "pos_checks_table_fk" FOREIGN KEY ("outlet_id","table_id") REFERENCES "public"."pos_tables"("outlet_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_counters" ADD CONSTRAINT "pos_counters_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_counters" ADD CONSTRAINT "pos_counters_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_tickets" ADD CONSTRAINT "pos_tickets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_tickets" ADD CONSTRAINT "pos_tickets_sent_by_member_id_members_id_fk" FOREIGN KEY ("sent_by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_tickets" ADD CONSTRAINT "pos_tickets_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_tickets" ADD CONSTRAINT "pos_tickets_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_tickets" ADD CONSTRAINT "pos_tickets_check_fk" FOREIGN KEY ("property_id","check_id") REFERENCES "public"."pos_checks"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_tickets" ADD CONSTRAINT "pos_tickets_station_fk" FOREIGN KEY ("property_id","station_id") REFERENCES "public"."pos_stations"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pos_check_line_modifiers_organization_id_property_id_index" ON "pos_check_line_modifiers" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "pos_check_line_modifiers_line_id_index" ON "pos_check_line_modifiers" USING btree ("line_id");--> statement-breakpoint
CREATE INDEX "pos_check_line_modifiers_option_id_index" ON "pos_check_line_modifiers" USING btree ("option_id");--> statement-breakpoint
CREATE INDEX "pos_check_lines_organization_id_property_id_index" ON "pos_check_lines" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "pos_check_lines_check_id_index" ON "pos_check_lines" USING btree ("check_id");--> statement-breakpoint
CREATE INDEX "pos_check_lines_item_id_index" ON "pos_check_lines" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "pos_check_lines_station_id_index" ON "pos_check_lines" USING btree ("station_id");--> statement-breakpoint
CREATE INDEX "pos_check_lines_ticket_id_index" ON "pos_check_lines" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "pos_check_lines_added_by_member_id_index" ON "pos_check_lines" USING btree ("added_by_member_id");--> statement-breakpoint
CREATE INDEX "pos_check_lines_voided_by_member_id_index" ON "pos_check_lines" USING btree ("voided_by_member_id");--> statement-breakpoint
CREATE INDEX "pos_check_lines_device_id_index" ON "pos_check_lines" USING btree ("device_id");--> statement-breakpoint
CREATE INDEX "pos_check_sends_organization_id_property_id_index" ON "pos_check_sends" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "pos_checks_organization_id_property_id_index" ON "pos_checks" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "pos_checks_open_idx" ON "pos_checks" USING btree ("outlet_id","status");--> statement-breakpoint
CREATE INDEX "pos_checks_table_id_index" ON "pos_checks" USING btree ("table_id");--> statement-breakpoint
CREATE INDEX "pos_checks_server_member_id_index" ON "pos_checks" USING btree ("server_member_id");--> statement-breakpoint
CREATE INDEX "pos_checks_opened_by_device_id_index" ON "pos_checks" USING btree ("opened_by_device_id");--> statement-breakpoint
CREATE INDEX "pos_counters_organization_id_index" ON "pos_counters" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "pos_tickets_organization_id_property_id_index" ON "pos_tickets" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "pos_tickets_check_id_index" ON "pos_tickets" USING btree ("check_id");--> statement-breakpoint
CREATE INDEX "pos_tickets_station_id_index" ON "pos_tickets" USING btree ("station_id");--> statement-breakpoint
CREATE INDEX "pos_tickets_sent_by_member_id_index" ON "pos_tickets" USING btree ("sent_by_member_id");--> statement-breakpoint
CREATE INDEX "pos_tickets_device_id_index" ON "pos_tickets" USING btree ("device_id");--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_home_outlet_id_pos_outlets_id_fk" FOREIGN KEY ("home_outlet_id") REFERENCES "public"."pos_outlets"("id") ON DELETE restrict ON UPDATE no action;
