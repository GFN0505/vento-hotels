ALTER TABLE "pos_checks" DROP CONSTRAINT "pos_checks_covers";--> statement-breakpoint
ALTER TABLE "pos_checks" ADD CONSTRAINT "pos_checks_covers" CHECK ("pos_checks"."covers" between 0 and 20);