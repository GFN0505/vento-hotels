ALTER TABLE "city_ledger_messages" ADD COLUMN "sending_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "payslip_emails" ADD COLUMN "sending_at" timestamp with time zone;