CREATE TABLE "pos_categories" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" integer NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pos_categories_property_id_id_unique" UNIQUE("property_id","id"),
	CONSTRAINT "pos_categories_name" CHECK (char_length("pos_categories"."name") between 2 and 30)
);
--> statement-breakpoint
CREATE TABLE "pos_item_prices" (
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"outlet_id" uuid NOT NULL,
	"price" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pos_item_prices_item_id_outlet_id_pk" PRIMARY KEY("item_id","outlet_id"),
	CONSTRAINT "pos_item_prices_price" CHECK ("pos_item_prices"."price" > 0),
	CONSTRAINT "pos_item_prices_currency" CHECK ("pos_item_prices"."currency" = 'NGN')
);
--> statement-breakpoint
CREATE TABLE "pos_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"station_id" uuid NOT NULL,
	"name" text NOT NULL,
	"tax_category" text NOT NULL,
	"available" boolean DEFAULT true NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pos_items_property_id_id_unique" UNIQUE("property_id","id"),
	CONSTRAINT "pos_items_name" CHECK (char_length("pos_items"."name") between 2 and 40),
	CONSTRAINT "pos_items_tax_category" CHECK ("pos_items"."tax_category" in ('food', 'beverage', 'exempt'))
);
--> statement-breakpoint
CREATE TABLE "pos_modifier_groups" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"name" text NOT NULL,
	"rule" text NOT NULL,
	"position" integer NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pos_modifier_groups_property_id_id_unique" UNIQUE("property_id","id"),
	CONSTRAINT "pos_modifier_groups_name" CHECK (char_length("pos_modifier_groups"."name") between 2 and 30),
	CONSTRAINT "pos_modifier_groups_rule" CHECK ("pos_modifier_groups"."rule" in ('one_required', 'one_optional', 'any'))
);
--> statement-breakpoint
CREATE TABLE "pos_modifier_options" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"name" text NOT NULL,
	"price" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"position" integer NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pos_modifier_options_name" CHECK (char_length("pos_modifier_options"."name") between 1 and 30),
	CONSTRAINT "pos_modifier_options_price" CHECK ("pos_modifier_options"."price" >= 0),
	CONSTRAINT "pos_modifier_options_currency" CHECK ("pos_modifier_options"."currency" = 'NGN')
);
--> statement-breakpoint
CREATE TABLE "pos_outlets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"closes_at" text NOT NULL,
	"prices_include_taxes" boolean DEFAULT true NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pos_outlets_property_id_id_unique" UNIQUE("property_id","id"),
	CONSTRAINT "pos_outlets_name" CHECK (char_length("pos_outlets"."name") between 2 and 40),
	CONSTRAINT "pos_outlets_kind" CHECK ("pos_outlets"."kind" in ('restaurant', 'bar')),
	CONSTRAINT "pos_outlets_closes_at" CHECK ("pos_outlets"."closes_at" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);
--> statement-breakpoint
CREATE TABLE "pos_station_outlets" (
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"station_id" uuid NOT NULL,
	"outlet_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pos_station_outlets_station_id_outlet_id_pk" PRIMARY KEY("station_id","outlet_id")
);
--> statement-breakpoint
CREATE TABLE "pos_stations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"name" text NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pos_stations_property_id_id_unique" UNIQUE("property_id","id"),
	CONSTRAINT "pos_stations_name" CHECK (char_length("pos_stations"."name") between 2 and 20)
);
--> statement-breakpoint
CREATE TABLE "pos_tables" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"outlet_id" uuid NOT NULL,
	"area" text NOT NULL,
	"name" text NOT NULL,
	"seats" integer NOT NULL,
	"shape" text NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pos_tables_name" CHECK (char_length("pos_tables"."name") between 1 and 12),
	CONSTRAINT "pos_tables_area" CHECK (char_length("pos_tables"."area") between 2 and 30),
	CONSTRAINT "pos_tables_seats" CHECK ("pos_tables"."seats" between 1 and 30),
	CONSTRAINT "pos_tables_shape" CHECK ("pos_tables"."shape" in ('round', 'square', 'rectangle'))
);
--> statement-breakpoint
ALTER TABLE "pos_categories" ADD CONSTRAINT "pos_categories_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_categories" ADD CONSTRAINT "pos_categories_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_item_prices" ADD CONSTRAINT "pos_item_prices_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_item_prices" ADD CONSTRAINT "pos_item_prices_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_item_prices" ADD CONSTRAINT "pos_item_prices_item_fk" FOREIGN KEY ("property_id","item_id") REFERENCES "public"."pos_items"("property_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_item_prices" ADD CONSTRAINT "pos_item_prices_outlet_fk" FOREIGN KEY ("property_id","outlet_id") REFERENCES "public"."pos_outlets"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_items" ADD CONSTRAINT "pos_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_items" ADD CONSTRAINT "pos_items_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_items" ADD CONSTRAINT "pos_items_category_fk" FOREIGN KEY ("property_id","category_id") REFERENCES "public"."pos_categories"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_items" ADD CONSTRAINT "pos_items_station_fk" FOREIGN KEY ("property_id","station_id") REFERENCES "public"."pos_stations"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_modifier_groups" ADD CONSTRAINT "pos_modifier_groups_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_modifier_groups" ADD CONSTRAINT "pos_modifier_groups_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_modifier_groups" ADD CONSTRAINT "pos_modifier_groups_item_fk" FOREIGN KEY ("property_id","item_id") REFERENCES "public"."pos_items"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_modifier_options" ADD CONSTRAINT "pos_modifier_options_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_modifier_options" ADD CONSTRAINT "pos_modifier_options_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_modifier_options" ADD CONSTRAINT "pos_modifier_options_group_fk" FOREIGN KEY ("property_id","group_id") REFERENCES "public"."pos_modifier_groups"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_outlets" ADD CONSTRAINT "pos_outlets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_outlets" ADD CONSTRAINT "pos_outlets_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_station_outlets" ADD CONSTRAINT "pos_station_outlets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_station_outlets" ADD CONSTRAINT "pos_station_outlets_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_station_outlets" ADD CONSTRAINT "pos_station_outlets_station_fk" FOREIGN KEY ("property_id","station_id") REFERENCES "public"."pos_stations"("property_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_station_outlets" ADD CONSTRAINT "pos_station_outlets_outlet_fk" FOREIGN KEY ("property_id","outlet_id") REFERENCES "public"."pos_outlets"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_stations" ADD CONSTRAINT "pos_stations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_stations" ADD CONSTRAINT "pos_stations_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_tables" ADD CONSTRAINT "pos_tables_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_tables" ADD CONSTRAINT "pos_tables_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_tables" ADD CONSTRAINT "pos_tables_outlet_fk" FOREIGN KEY ("property_id","outlet_id") REFERENCES "public"."pos_outlets"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pos_categories_organization_id_property_id_index" ON "pos_categories" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pos_categories_name_unique" ON "pos_categories" USING btree ("property_id",lower("name")) WHERE "pos_categories"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "pos_item_prices_organization_id_property_id_index" ON "pos_item_prices" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "pos_item_prices_outlet_id_index" ON "pos_item_prices" USING btree ("outlet_id");--> statement-breakpoint
CREATE INDEX "pos_items_organization_id_property_id_index" ON "pos_items" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "pos_items_category_id_index" ON "pos_items" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "pos_items_station_id_index" ON "pos_items" USING btree ("station_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pos_items_name_unique" ON "pos_items" USING btree ("property_id",lower("name")) WHERE "pos_items"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "pos_modifier_groups_organization_id_property_id_index" ON "pos_modifier_groups" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "pos_modifier_groups_item_id_index" ON "pos_modifier_groups" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "pos_modifier_options_organization_id_property_id_index" ON "pos_modifier_options" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "pos_modifier_options_group_id_index" ON "pos_modifier_options" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "pos_outlets_organization_id_property_id_index" ON "pos_outlets" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pos_outlets_name_unique" ON "pos_outlets" USING btree ("property_id",lower("name")) WHERE "pos_outlets"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "pos_station_outlets_organization_id_property_id_index" ON "pos_station_outlets" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "pos_station_outlets_outlet_id_index" ON "pos_station_outlets" USING btree ("outlet_id");--> statement-breakpoint
CREATE INDEX "pos_stations_organization_id_property_id_index" ON "pos_stations" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pos_stations_name_unique" ON "pos_stations" USING btree ("property_id",lower("name")) WHERE "pos_stations"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "pos_tables_organization_id_property_id_index" ON "pos_tables" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "pos_tables_outlet_id_index" ON "pos_tables" USING btree ("outlet_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pos_tables_name_unique" ON "pos_tables" USING btree ("outlet_id",lower("name")) WHERE "pos_tables"."archived_at" is null;