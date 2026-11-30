# 0035 · Invoices are numbered per company without gaps and frozen when issued; e-invoicing comes through a provider interface

- **Date:** 2026-11-29
- **Status:** accepted

## Context
Corporate accounts won't pay without an invoice, and in Nigerian hotels the "invoice" is often a Word document numbered by whoever typed it: the easiest place for billing to leak. The release plan had invoice PDFs in Stage 5, but Stage 1's settle-to-company at check-out (brick 12) needs one. At the same time NRS (formerly FIRS) is rolling out e-invoicing through MBS: invoices validated by an accredited system integrator, with an IRN and QR code, medium taxpayers live from 1 July 2026 and enforcement from early 2027 on its public timeline (to verify), and buyers unable to claim input VAT on invoices not validated. Which of a group's companies fall in scope, from when, and through which provider is not settled. The city ledger spec's open question 2 asked the owner whether to issue a numbered invoice PDF now or wait for e-invoicing; the owner decided on 29 Nov 2026, as recommended: a numbered A4 invoice now, e-invoicing added through a provider later without changing invoices.

## Decision
- **Issued only by settlement.** An invoice is issued when a company folio is settled to the city ledger (at check-out, or from the folio for a cancelled or no-show stay), in the same transaction, through `issueInvoice()`. One invoice per settlement, one active invoice per folio.
- **Numbered per company (legal entity)**, `{prefix}-{000000}` (KHL-000119), gapless and never reused. Each company has a row in `invoice_counters` (prefix 2–5 capitals unique in the group, first number, next number, first issued at), set on Settings › Companies and fixed once the company issues its first numbered invoice; a company can continue its old system's sequence. The counter row is locked `FOR UPDATE` inside the settlement transaction (money lock **2f**, after the corporate account row at 2e), so a failed settlement rolls its number back and two hotels of one company never take the same number. **Voided invoices keep their number**; the next invoice takes the next one. Opening balances from the old system are invoices of kind `opening` with their old numbers and take no number from the sequence.
- **Frozen at issue.** The invoice stores its data snapshot (`InvoiceData`: lines from the stored postings and tax lines, the hotel, the owning company as on the issue date, the account, dates, amounts, amount in words) and its **SHA-256** over canonical JSON. A database trigger (`vento_set_once`) refuses every delete and every update except setting the void columns once and the e-invoice columns once. Every PDF is rendered from the snapshot, so a reprint ("REPRINT · copy n") is the same document. A void happens only with a same-day reverse check-out, which stamps it VOID; later corrections wait for credit notes (Stage 5).
- **E-invoicing behind `EInvoiceProvider`** (`apps/api/src/providers/einvoice.ts`, beside the other providers of decision 0011). After the settlement commits, `afterIssue()` hands each new invoice (id, number, snapshot, hash) to the provider; today's provider is a no-op, so the nullable columns `einvoiceStatus`, `einvoiceReference`, `einvoiceQr` and `einvoiceSubmittedAt` stay empty. A provider may set them once and never changes the invoice's content. No fiscal number, IRN or QR code is shown or invented before then.

## Consequences
- Every company's invoices form an unbroken sequence an auditor can check; a gap or a duplicate is impossible by construction (tested with 200 concurrent settlements across two hotels of one company).
- Invoices can't drift from what was billed: a later rate, tax, address or name change never alters an issued invoice or its reprint.
- Mistakes after the business date can't be fixed by voiding; they need credit notes (Stage 5). Until then, the same-day reverse check-out is the only correction.
- Settlements of one company serialize on its counter row (and on the account row), which is fine at hotel volumes.
- Adding NRS e-invoicing is a new provider and a job to submit and retry, not a change to invoices; we must pick the provider before the pilot company's enforcement date (open question in `docs/DOMAIN.md`). If MBS requires validation before an invoice may be issued, the provider call moves before issue and this record is superseded.
- The trigger means brick 17's opening balance undo can't delete opening invoices; it must void them or the trigger gains a narrow rule for opening rows of an import job.
- Invoice PDFs move from Stage 5 to Stage 1 in `docs/PRODUCT.md`.

## Alternatives considered
- **Wait for NRS e-invoicing before issuing invoices:** companies won't pay without one in the meantime, and hand-typed invoices keep leaking.
- **Number per hotel, or per group:** the legal issuer is the company that owns the hotel; its VAT and its sequence belong to it, and two hotels of one company must share one sequence.
- **A sequence or `max(number) + 1` instead of a locked counter row:** Postgres sequences leave gaps on rollback; `max + 1` races without a lock.
- **Store the rendered PDF instead of the data snapshot:** renders are cheap from the snapshot, and the snapshot is what a provider and tests need; storing bytes adds a bucket object per invoice without making it more trustworthy.
- **Let finance edit or delete an invoice:** the opposite of what an invoice is for; corrections are reversals with a reason (decision 0004).
