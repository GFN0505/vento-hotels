-- Kitchen display and tickets (Stage 3 brick 3, plan ⚑ 3): a kitchen_display device's stations, its
-- "print tickets as they arrive" setting, and on each ticket when it was first printed, whether by
-- the sending tablet offline, and when it was bumped by which display.
CREATE TABLE "kitchen_display_stations" (
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"station_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kitchen_display_stations_device_id_station_id_pk" PRIMARY KEY("device_id","station_id")
);
--> statement-breakpoint
ALTER TABLE "pos_tickets" ADD COLUMN "printed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pos_tickets" ADD COLUMN "printed_offline" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "pos_tickets" ADD COLUMN "bumped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pos_tickets" ADD COLUMN "bumped_by_device_id" uuid;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "prints_tickets" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "kitchen_display_stations" ADD CONSTRAINT "kitchen_display_stations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_display_stations" ADD CONSTRAINT "kitchen_display_stations_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_display_stations" ADD CONSTRAINT "kitchen_display_stations_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_display_stations" ADD CONSTRAINT "kitchen_display_stations_station_fk" FOREIGN KEY ("property_id","station_id") REFERENCES "public"."pos_stations"("property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "kitchen_display_stations_organization_id_property_id_index" ON "kitchen_display_stations" USING btree ("organization_id","property_id");--> statement-breakpoint
CREATE INDEX "kitchen_display_stations_station_id_index" ON "kitchen_display_stations" USING btree ("station_id");--> statement-breakpoint
ALTER TABLE "pos_tickets" ADD CONSTRAINT "pos_tickets_bumped_by_device_id_devices_id_fk" FOREIGN KEY ("bumped_by_device_id") REFERENCES "public"."devices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pos_tickets_bumped_by_device_id_index" ON "pos_tickets" USING btree ("bumped_by_device_id");--> statement-breakpoint
CREATE INDEX "pos_tickets_open_by_station" ON "pos_tickets" USING btree ("property_id","station_id","sent_at") WHERE "pos_tickets"."bumped_at" is null;