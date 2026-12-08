CREATE TABLE "pos_item_photos" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"name" text NOT NULL,
	"storage_key" text NOT NULL,
	"content_type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pos_items" ADD COLUMN "photo" text;--> statement-breakpoint
ALTER TABLE "pos_item_photos" ADD CONSTRAINT "pos_item_photos_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_item_photos" ADD CONSTRAINT "pos_item_photos_property_fk" FOREIGN KEY ("organization_id","property_id") REFERENCES "public"."properties"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pos_item_photos_name_unique" ON "pos_item_photos" USING btree ("name");--> statement-breakpoint
CREATE INDEX "pos_item_photos_organization_id_property_id_index" ON "pos_item_photos" USING btree ("organization_id","property_id");