ALTER TABLE "pos_outlets" ADD COLUMN "guest_menu_on" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "pos_outlets" ADD COLUMN "guest_menu_slug" text;--> statement-breakpoint
CREATE UNIQUE INDEX "pos_outlets_guest_menu_slug_unique" ON "pos_outlets" USING btree ("guest_menu_slug");--> statement-breakpoint
ALTER TABLE "pos_outlets" ADD CONSTRAINT "pos_outlets_guest_menu" CHECK ("pos_outlets"."guest_menu_slug" is null or "pos_outlets"."guest_menu_slug" ~ '^[A-Za-z0-9_-]{16}$');--> statement-breakpoint
ALTER TABLE "pos_outlets" ADD CONSTRAINT "pos_outlets_guest_menu_on" CHECK (not "pos_outlets"."guest_menu_on" or "pos_outlets"."guest_menu_slug" is not null);