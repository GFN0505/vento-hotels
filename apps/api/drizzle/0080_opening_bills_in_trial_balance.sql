-- Opening bills brought in before the company's opening trial balance carry no journal: the trial
-- balance's accounts payable holds them (ledger/opening.ts).
ALTER TABLE "bills" DROP CONSTRAINT "bills_posted";--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_posted" CHECK ("bills"."status" not in ('approved', 'part_paid', 'paid') or "bills"."journal_id" is not null or "bills"."opening");