CREATE TYPE "public"."site_deposit_rule" AS ENUM('first_night', 'percent');--> statement-breakpoint
CREATE TYPE "public"."site_payment" AS ENUM('hotel', 'deposit', 'full');--> statement-breakpoint
CREATE TYPE "public"."site_payment_status" AS ENUM('awaiting', 'paid', 'released');--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'site_payment_received';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'site_refund_due';--> statement-breakpoint
ALTER TYPE "public"."payment_request_kind" ADD VALUE 'checkout';--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT "payments_shift";--> statement-breakpoint
ALTER TABLE "folio_postings" ALTER COLUMN "by_member_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ALTER COLUMN "by_member_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_requests" ALTER COLUMN "shift_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_requests" ALTER COLUMN "member_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "booking_sites" ADD COLUMN "payment" "site_payment" DEFAULT 'hotel' NOT NULL;--> statement-breakpoint
ALTER TABLE "booking_sites" ADD COLUMN "deposit_rule" "site_deposit_rule";--> statement-breakpoint
ALTER TABLE "booking_sites" ADD COLUMN "deposit_percent" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "site_bookings" ADD COLUMN "pay_now" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "site_bookings" ADD COLUMN "pay_kind" "site_payment";--> statement-breakpoint
ALTER TABLE "site_bookings" ADD COLUMN "payment_hold_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "site_bookings" ADD COLUMN "payment_status" "site_payment_status";--> statement-breakpoint
CREATE INDEX "site_bookings_awaiting_index" ON "site_bookings" USING btree ("payment_hold_until") WHERE "site_bookings"."payment_status" = 'awaiting';--> statement-breakpoint
ALTER TABLE "booking_sites" ADD CONSTRAINT "booking_sites_deposit" CHECK (("booking_sites"."payment"::text = 'deposit') = ("booking_sites"."deposit_rule" is not null) and ("booking_sites"."deposit_rule"::text = 'percent') = ("booking_sites"."deposit_percent" is not null) and ("booking_sites"."deposit_percent" is null or "booking_sites"."deposit_percent" between 10 and 100));--> statement-breakpoint
ALTER TABLE "site_bookings" ADD CONSTRAINT "site_bookings_payment" CHECK (("site_bookings"."payment_status" is null) = ("site_bookings"."pay_now" is null) and ("site_bookings"."pay_now" is null) = ("site_bookings"."pay_kind" is null) and ("site_bookings"."pay_now" is null) = ("site_bookings"."payment_hold_until" is null) and ("site_bookings"."pay_now" is null or "site_bookings"."pay_now" > 0) and ("site_bookings"."pay_kind" is null or "site_bookings"."pay_kind"::text <> 'hotel'));--> statement-breakpoint
ALTER TABLE "folio_postings" ADD CONSTRAINT "folio_postings_person" CHECK ("folio_postings"."by_member_id" is not null or ("folio_postings"."source" = 'payment' and "folio_postings"."payment_id" is not null));--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_person" CHECK ("payments"."by_member_id" is not null or ("payments"."method"::text = 'paystack' and "payments"."shift_id" is null));--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_shift" CHECK ("payments"."shift_id" is not null or ("payments"."method" = 'bank_transfer' and "payments"."direction" = 'out') or "payments"."method"::text in ('city_ledger', 'brought_forward') or ("payments"."method"::text = 'paystack' and "payments"."by_member_id" is null));--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_site" CHECK (("payment_requests"."kind"::text = 'checkout') = ("payment_requests"."shift_id" is null) and ("payment_requests"."shift_id" is null) = ("payment_requests"."member_id" is null));--> statement-breakpoint
-- The booking site's checkout has no shift (Stage 4 brick 2): compared null-safely, so a request's
-- shift still can't change, from none to one or back.
CREATE OR REPLACE FUNCTION vento_payment_request_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Payment requests are never deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.applied <> OLD.applied OR NEW.guest_fee <> OLD.guest_fee OR NEW.gross <> OLD.gross
    OR NEW.folio_id <> OLD.folio_id OR NEW.shift_id IS DISTINCT FROM OLD.shift_id
    OR NEW.reference <> OLD.reference OR NEW.connection_id <> OLD.connection_id
    OR NEW.organization_id <> OLD.organization_id OR NEW.property_id <> OLD.property_id THEN
    RAISE EXCEPTION 'A payment request''s amounts and folio are fixed.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status::text <> OLD.status::text AND NOT (
    OLD.status::text = 'waiting'
    OR (OLD.status::text IN ('expired', 'stopped') AND NEW.status::text = 'paid')
  ) THEN
    RAISE EXCEPTION 'A payment request can''t go from % to %.', OLD.status, NEW.status
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.payment_id IS NOT NULL AND NEW.payment_id IS DISTINCT FROM OLD.payment_id THEN
    RAISE EXCEPTION 'A paid request keeps its payment.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
