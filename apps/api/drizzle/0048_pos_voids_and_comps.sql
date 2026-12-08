-- Voids after send and comps (Stage 3 brick 4, plan ⚑ 6): approval kinds pos_void and pos_comp and the
-- offline PIN method; VOID tickets; on each line who approved a void after send, its VOID ticket, and a
-- comp (₦0.00 line, its menu price kept as the comp value, the reason and who comped and approved it),
-- with the outbox key that made each change; and each PIN's offline approval key (salt:scrypt).
ALTER TYPE "public"."approval_kind" ADD VALUE 'pos_void';--> statement-breakpoint
ALTER TYPE "public"."approval_kind" ADD VALUE 'pos_comp';--> statement-breakpoint
ALTER TYPE "public"."approval_method" ADD VALUE 'pin_offline';--> statement-breakpoint
ALTER TABLE "pos_check_lines" DROP CONSTRAINT "pos_check_lines_prices";--> statement-breakpoint
ALTER TABLE "pos_check_lines" DROP CONSTRAINT "pos_check_lines_sent";--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD COLUMN "void_approver_member_id" uuid;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD COLUMN "void_ticket_id" uuid;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD COLUMN "void_key" uuid;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD COLUMN "comp_key" uuid;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD COLUMN "comped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD COLUMN "comp_reason" text;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD COLUMN "comp_note" text;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD COLUMN "comp_value" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD COLUMN "comped_by_member_id" uuid;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD COLUMN "comped_by_name" text;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD COLUMN "comp_approver_member_id" uuid;--> statement-breakpoint
ALTER TABLE "pos_tickets" ADD COLUMN "kind" text DEFAULT 'order' NOT NULL;--> statement-breakpoint
ALTER TABLE "member_pins" ADD COLUMN "offline_key" text;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD CONSTRAINT "pos_check_lines_void_approver_member_id_members_id_fk" FOREIGN KEY ("void_approver_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD CONSTRAINT "pos_check_lines_comped_by_member_id_members_id_fk" FOREIGN KEY ("comped_by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD CONSTRAINT "pos_check_lines_comp_approver_member_id_members_id_fk" FOREIGN KEY ("comp_approver_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD CONSTRAINT "pos_check_lines_void_ticket_fk" FOREIGN KEY ("check_id","void_ticket_id") REFERENCES "public"."pos_tickets"("check_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pos_check_lines_void_ticket_id_index" ON "pos_check_lines" USING btree ("void_ticket_id");--> statement-breakpoint
CREATE INDEX "pos_check_lines_void_approver_member_id_index" ON "pos_check_lines" USING btree ("void_approver_member_id");--> statement-breakpoint
CREATE INDEX "pos_check_lines_comped_by_member_id_index" ON "pos_check_lines" USING btree ("comped_by_member_id");--> statement-breakpoint
CREATE INDEX "pos_check_lines_comp_approver_member_id_index" ON "pos_check_lines" USING btree ("comp_approver_member_id");--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD CONSTRAINT "pos_check_lines_void_ticket" CHECK ("pos_check_lines"."void_ticket_id" is null or ("pos_check_lines"."status" = 'voided' and "pos_check_lines"."ticket_id" is not null));--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD CONSTRAINT "pos_check_lines_comped" CHECK (("pos_check_lines"."comped_at" is null) = ("pos_check_lines"."comp_reason" is null) and ("pos_check_lines"."comped_at" is null) = ("pos_check_lines"."comp_value" is null) and ("pos_check_lines"."comped_at" is null or "pos_check_lines"."line_total" = 0));--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD CONSTRAINT "pos_check_lines_prices" CHECK ("pos_check_lines"."unit_price" > 0 and ("pos_check_lines"."line_total" > 0 or "pos_check_lines"."comped_at" is not null));--> statement-breakpoint
ALTER TABLE "pos_check_lines" ADD CONSTRAINT "pos_check_lines_sent" CHECK (("pos_check_lines"."ticket_id" is null) = ("pos_check_lines"."sent_at" is null) and ("pos_check_lines"."status" <> 'sent' or "pos_check_lines"."ticket_id" is not null) and ("pos_check_lines"."status" <> 'new' or "pos_check_lines"."ticket_id" is null));--> statement-breakpoint
ALTER TABLE "pos_tickets" ADD CONSTRAINT "pos_tickets_kind" CHECK ("pos_tickets"."kind" in ('order', 'void'));