ALTER TABLE "payroll_runs" ADD COLUMN "attendance_ack_reason" text;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD COLUMN "attendance_ack_by_member_id" uuid;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD COLUMN "attendance_ack_by_name" text;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD COLUMN "attendance_ack_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD COLUMN "attendance_ack_counted" integer;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD COLUMN "attendance_ack_expected" integer;