# Allocation and credit notes

- **Status:** built (Stage 5 brick 3; approved as Stage 5 plan row 3, owner 13 Dec 2026, ⚑ 7 and ⚑ 9 as recommended)
- **Stage:** 5 (brick 3 of `stage-5-plan.md`)
- **Module:** Finance (city ledger), with Guests & Sales (travel agents)
- **Walkthroughs:** `docs/journeys/00-golden-thread.md` hop 10 (the receipt is allocated to the invoices the remittance names; the Stage 1 "oldest first" paragraph becomes history) and its edge case "Transfer short of the invoices" (WHT recorded).
- **Screens:** #10 corporate account (Invoices with credit notes and WHT, Payments received with **Allocate**, Unallocated); #15 `CityLedger` (the Allocate panel); #45 `ARAP` (credit note row and sheet); #21 A4 invoice (the credit note PDF, the statement). No separate Receivables page in this brick: the account page carries #45's rows.
- **Decisions:** 0035 (frozen invoices; this brick ends "later corrections wait for credit notes"), 0040 (travel agents bill through a corporate account), 0004 (append-only ledger), 0027 (approvals re-check limits when used).

## Problem
A company's payment is applied to its oldest invoices, not to the ones its remittance names, so Kunle can't tell Acme which invoices are paid. Companies deduct WHT and pay short, and the shortfall ages as if they owed it. A wrong invoice can only be voided on the same day; after that nothing corrects it. Travel agents who pay through a corporate account can't be billed to it.

## Persona and job
- **Finance** (Kunle), weekly, on a laptop: receives a transfer, allocates it to the invoices named on the remittance, records the WHT deducted, approves credit notes.
- **GM** (Tunde): drafts a credit note for a wrong rate, with a reason.
- **Owner** (Adaeze): approves credit notes like finance; sees every credit note on the daily report.
- **Reservations / GM:** links a travel agent to the corporate account it pays through.

## Success looks like
- After a receipt, every naira is either on a named invoice or shown as Unallocated; the account's balance is unchanged by how it's allocated.
- An invoice short-paid by WHT shows Paid with "WHT ₦… · certificate Awaited", not overdue.
- A wrong past invoice is corrected by a numbered, approved credit note that posts to the ledger, with no gaps in the numbers.

## User flow
1. Kunle receives Acme's ₦2,260,000.00 bank line (Cash › Matching, **Receive to city ledger**) as today. The preview now has **Allocate**: each open invoice with its open amount and an amount field, prefilled oldest first; he types ₦1,720,000.00 on the 12 Oct opening balance and ₦540,000.00 on KHL-000120. Footer: "Allocated ₦2,260,000.00 · Unallocated ₦0.00". **Receive ₦2,260,000.00** (2 clicks plus typing).
2. Halden Oil Services pays ₦1,425,000.00 against a ₦1,500,000.00 invoice. In Allocate, Kunle ticks **WHT deducted** on that row: amount ₦75,000.00, certificate number or **Awaited**. The invoice reads Paid, "WHT ₦75,000.00 · Awaited". Later, **Add certificate** on the invoice fills the number.
3. On the account page, a receipt with money left shows "₦… unallocated" and **Allocate**, opening the same panel for that receipt. **Change allocation** replaces a receipt's allocation (with a reason).
4. Tunde opens an invoice on Acme's page, **New credit note**: amount (all-in, up to the limit shown) or **Whole invoice**, reason. Preview: net, each tax, total, all negative. **Submit for approval**. Kunle (or Adaeze) approves in the approvals inbox; on approval it gets `KHL-CN-000001`, is frozen, and its PDF opens from the invoice row.
5. Settings › Travel agents › an agent › **Bills to corporate account** (select, or None). Booking for that agent sets the stay's bill-to to that account.

## Acceptance criteria

### Main path
- **Allocations are stored**, replacing oldest-first at read time. An allocation is (source, invoice, amount) where the source is a receipt or an approved credit note. Append-only: a change or a released receipt stamps `releasedAt` on the old rows and writes new ones. Sum per source ≤ its amount; sum per invoice (allocations + WHT + its own credit notes) ≤ the invoice amount; both checked under the account row lock (`FOR UPDATE`, as receive does).
- **Balance** = issued invoices − active receipts − approved credit notes − WHT, unchanged in total. **Open** per invoice = amount − allocations − WHT. **Unallocated** per account = receipts and credit notes not allocated; shown on the account page, the statement, the corporate list and the city ledger ageing report as its own column (it lowers the balance but doesn't age). Ageing buckets read open amounts per invoice.
- **Migration:** existing active receipts are frozen as oldest-first allocations (what the read-time rule gave), in the migration itself, per company and account in receipt order. Balances before and after are equal (tested).
- **Receive:** the preview's allocation defaults to oldest first and can be edited; whatever isn't allocated stays Unallocated. Undo and Reverse release the receipt's allocations and WHT.
- **WHT deducted** per invoice, recorded with a receipt's allocation: amount, and certificate number or **Awaited**. Only on a row that also gets money from the same receipt, and at most 10% of that row (allocation + WHT): a sanity guard against WHT used as a write-off, not a statutory rate (the amount stays the company's own deduction, typed). Not an exception. Reduces the invoice's open amount. A certificate number can be added later (audited, no posting). Removed only by **Change allocation** or a released receipt.
- **Credit note:** against one issued invoice of kind `stay` (not voided, not an opening balance), for part or all. Limit: invoice amount − credit notes already approved or pending on it (⚑ 9: open plus paid). Tax lines reversed in proportion: each line (net by charge code, each tax) × amount ÷ invoice total, rounded half-up with `toAmount`, the rounding remainder on the largest line so lines sum to the amount. Draft with a reason → pending approval → approved (numbered, frozen with snapshot and SHA-256 like an invoice, `vento_set_once`-style trigger) or rejected/withdrawn (no number). Number: gapless per company, `{prefix}-CN-{000001}`, its own counter, taken in the approving transaction. On approval it is allocated to its invoice up to the open amount; the rest is Unallocated on the account, and **Allocate** / **Change allocation** on the credit note's row places it like a receipt's (no WHT), under the same limits and lock. The share it gave its own invoice on approval always stays there: only the remainder above it moves (owner, 14 Dec 2026). A same-day reverse check-out is refused while a credit note waits on the invoice or was approved on it (withdraw it first, or settle it with finance).
- **Credit note PDF** (A4, from the snapshot, REPRINT copy n), shown on the invoice row and the account page. The statement lists credit notes and WHT; "Payments are applied to the oldest invoice first" is replaced by the allocations.
- **Travel agents (⚑ 7):** `billsToAccountId` on the agent (a corporate account, nullable, not archived). Booking for a linked agent sets the stay's bill-to to that account, so credit limits, settlement and invoices work unchanged. Agents with no link pay as guests do.

### Organization isolation
- Every new table has `organizationId`; ids from another group give "not found" (tested for allocate, WHT, credit note, approval, agent link).

### Property scoping
- Allocate and WHT need `city_ledger.receive` and access to every active hotel of the company (as receive). A credit note needs `city_ledger.credit_note` and access to the invoice's hotel; approving needs access to it too.

### Permissions, limits and approvals
- Allocation, Change allocation and WHT use `city_ledger.receive`; Change allocation needs a reason.
- New `city_ledger.credit_note` (GM, finance): drafts with a reason. Approval kind `credit_note`: finance or owner, never the drafter, no amount limit, re-checked when used (the limit and the invoice state again).
- Linking an agent uses the existing travel agent edit permission.

### Audit events
- `city_ledger.allocated` (receipt, before/after allocations, reason when changed), `city_ledger.wht_recorded`, `city_ledger.wht_certificate_added`, `city_ledger.credit_note_drafted`, `…_approved` (approver, number, hash), `…_rejected`, `…_withdrawn`, `travel_agent.updated` (bill-to before/after).

### Leakage exceptions
- `credit_note` on every approval: company, invoice, number, amount, reason, drafter, approver; on the owner's daily report.

### Offline behaviour
- Needs a connection (standard offline state); nothing queues.

### Business date
- WHT posts on the business date of the receipt's hotel when recorded, and a release posts on that same hotel's business date when released (even when the invoice is another hotel's); a credit note on the business date of the invoice's hotel when approved. Both land in that date's `ledger.post-day` journal.

### Tax lines
- Reversed in proportion from the invoice's frozen lines, never recalculated. Statutory values stay To verify data. The WHT amount is typed (the company's deduction), not computed.

### Foreign currency
- NGN only, like the city ledger.

### Availability locking
- Not relevant.

### Empty, error and edge cases
- Allocating more than the receipt or an invoice's open amount: "That's more than ₦… left on {invoice}."
- Credit note above the limit, on a voided invoice, or on an opening balance: refused with the reason.
- An invoice voided by a same-day reverse check-out releases its allocations to Unallocated.
- A locked month: posting follows brick 2 (`ledger_post_blocked`).
- No open invoices: Allocate says "Nothing open on this account. The receipt stays unallocated."

## Behind the scenes
- **Folio postings:** none; credit notes don't touch folios.
- **Night audit:** unchanged; `ledger.post-day` reads the date's WHT and approved credit notes.
- **Ledger** (brick 2's posting and mapping): WHT: Dr WHT receivable (a system account, mappable), Cr city ledger control. Credit note: Dr each charge code's mapped income account (net) and each tax's mapped payable, Cr city ledger control. Unmapped goes to Suspense.
- **Jobs:** none new.
- **Notifications:** the approval goes to the approvals inbox as other approvals.

## UI copy
Follow `ux-writing`. **Allocate**, "Allocated ₦… · Unallocated ₦…", **Unallocated**, **Change allocation**, **WHT deducted**, "Certificate number", **Awaited**, **Add certificate**, "WHT ₦… · Awaited", **New credit note**, **Whole invoice**, **Submit for approval**, "Credit note KHL-CN-000001 · against KHL-000120 · {reason}", **Bills to corporate account**.

## Out of scope
- Reminders, NRS e-invoicing of credit notes, anything from brick 4 onward
- a Receivables page, new invoices outside settlement, credit notes on opening balances
- agent ledgers, agent logins, commission netting
- refunds of unallocated credit (a manual journal does it)

## Tests
- Service: allocation limits under the lock; an Allocate and a Receive at once on one invoice (one wins); WHT only beside an allocation and at most 10%; a WHT release dated by the receipt's hotel when two hotels are on different dates; Allocate, WHT and a credit note's remainder refused without every hotel of the company; a credit note's remainder allocated; two pending notes on one invoice (the second over what is left refused, both approved); an invoice voided between draft and approval; reverse check-out refused with a credit note; a draft and an approval refused at a hotel outside access; migration freezes oldest first with equal balances; Unallocated and ageing; undo/reverse release; WHT posting lines; credit note proportion and rounding, limit, voided/opening refused, gapless numbering under concurrent approvals, self-approval refused, hash frozen, exception written, posting lines; agent link sets bill-to; cross-organization.
- e2e (desktop and phone): Acme's receipt allocated to named invoices; credit note drafted by Tunde and approved by Kunle; golden thread hop 10's `test.fixme` enabled.
- Accessibility lines for the Allocate panel and credit note sheet, light and dark.

## Demo seed
Acme's 15 Dec ₦2,260,000.00 receipt allocated per hop 10; Halden Oil Services short-paid by WHT with the certificate **Awaited**; one ₦73,500.00 credit note (rate correction) drafted by Tunde, waiting for Kunle's approval; one travel agent linked to a corporate account. A one-off `apps/api/src/seed/allocation-credit-notes-once.ts` does the same on an already-seeded database, idempotently.
