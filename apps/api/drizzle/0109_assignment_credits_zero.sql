ALTER TABLE "assignments" DROP CONSTRAINT "assignments_credits";--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_credits" CHECK ("assignments"."credits" >= 0);