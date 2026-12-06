ALTER TYPE "public"."assignment_progress_step" ADD VALUE 'pass';--> statement-breakpoint
ALTER TYPE "public"."assignment_progress_step" ADD VALUE 'fail';--> statement-breakpoint
ALTER TABLE "assignments" ADD COLUMN "inspected_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "assignments" ADD COLUMN "inspected_by_member_id" uuid;--> statement-breakpoint
ALTER TABLE "assignments" ADD COLUMN "fail_count" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "assignments" ADD COLUMN "fail_items" jsonb;--> statement-breakpoint
ALTER TABLE "assignments" ADD COLUMN "fail_note" text;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_inspected_by_member_id_members_id_fk" FOREIGN KEY ("inspected_by_member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assignments_inspected_by_member_id_index" ON "assignments" USING btree ("inspected_by_member_id");--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_fail_count" CHECK ("assignments"."fail_count" >= 0);