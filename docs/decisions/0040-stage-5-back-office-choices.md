# 0040 · Stage 5 back office: ledger by job, one e-invoicing provider, no money movement

- **Date:** 2026-12-13
- **Status:** accepted
- **Spec:** `docs/specs/stage-5-plan.md`

## Context
The Stage 5 plan (⚑ 4, 6, 7, 8 and 12) made five lasting choices. The owner took every recommendation on 13 Dec 2026.

## Decision
- **The ledger posts by job, with a Suspense account.** Each hotel gets one journal per business date. A pg-boss job posts it right after night audit's roll, never inside the roll. The journal balances by construction from the day close. Lines with no account mapping go to a Suspense account that finance can see. The job is idempotent per hotel and date, and it backfills from go-live.
- **One e-invoicing provider.** NRS e-invoicing goes through a single accredited provider that is both System Integrator and Access Point Provider. It sits behind `EInvoiceProvider`, with a mock. There is no direct NRS integration. Decision 0035 holds unless NRS requires validation before an invoice is issued.
- **Vento never moves money.** Supplier and salary payments are recorded in Vento. Payroll exports a bank schedule file. The bank statement confirms each payment.
- **Commission is a supplier bill.** OTA and travel agent commission is entered as supplier bills against a Commission expense account. Vento doesn't track commission per booking.
- **Travel agents bill through a corporate account.** An agent is billed through a linked corporate account, reusing that account's credit, invoices and collections. There is no separate agent ledger.

## Consequences
- A missing account mapping never blocks a hotel's night audit; finance clears Suspense instead.
- The e-invoicing provider can be replaced by writing a new adapter.
- There is no second money-approval path and no bank API to secure.
- The P&L shows commission cost without a commission model.
- Billing agents needs no new ledger.

## Alternatives considered
- **Posting inside the roll:** one unmapped code would stop a hotel's night.
- **Direct NRS integration:** Vento would need its own accreditation and security audit.
- **Paying through Paystack Transfers:** would need its own approvals and money controls.
- **Commission tracked per booking:** outside the MVP pick.
- **A separate agent ledger:** would duplicate the corporate one.
