# The ledger posts itself

- **Status:** approved (Stage 5 brick 2; Stage 5 plan row 2, owner 13 Dec 2026, ⚑ 3 and 4 as recommended)
- **Stage:** 5 (brick 2 of `stage-5-plan.md`)
- **Module:** Finance
- **Walkthroughs:** `docs/journeys/00-golden-thread.md` hop 8 (ledger lines, "Protected by"), hops 9 and 10 (only the lines this brick posts); `docs/journeys/night-audit.md` (a line after the roll: the journal is queued).
- **Screens:** #15 Ledger and journals (`Journals`, lines "created by night audit"); P&L and account detail on the #35 report viewer.
- **Decisions:** 0004 (append-only ledger), 0021 (`finance` switch), 0036 (closed dates, day close), 0040 (the ledger posts by job, with Suspense).

## Problem
Brick 1 gave each company a chart, a mapping and manual journals, but nothing a hotel records reaches the ledger. Kunle still rebuilds each day's revenue, taxes and takings from reports. Every closed business date should post itself, balanced, without anyone typing, and the GM should read their hotel's P&L.

## Persona and job
- **Finance** (Kunle), daily and at month end, on a laptop: sees each hotel's day posted, maps what landed in Suspense, reads the P&L and an account's detail before locking the month.
- **Owner** (Adaeze): reads the P&L by hotel and department.
- **GM** (Tunde): reads the P&L of their own hotels only.

## Success looks like
- Every closed business date of every hotel has exactly one posted journal in its company's ledger, balanced, with nothing typed.
- A charge code nobody mapped never stops night audit; its money waits in Suspense, and the Ledger page says so.
- The trial balance and P&L for a month agree with that month's day closes.

## User flow
1. Night audit rolls Kora Victoria Island's 25 Nov. Right after the roll commits, a job posts journal `JE-KHL-26-11-nnnn`, source **Night audit**, dated 25 Nov, hotel Kora Victoria Island, memo "Kora Victoria Island · day close 25 Nov 2026".
2. Kunle opens **Finance › Ledger › Journals**. The night audit journals sit beside manual ones, with the source filter **Night audit**. Opening one shows its lines (account, hotel, department, debit, credit) and "Created by night audit".
3. Above the tabs: "₦84,000.00 in suspense · map 2 charge codes". **Map** opens the Mapping tab filtered to unmapped items. Mapping fixes future postings; what already sits in Suspense is moved with a manual journal (brick 1).
4. **Reports › P&L:** company, hotel (or all the company's hotels), month. Income and expenses by USALI department, month and year to date. Tunde gets only his hotel and no company total.
5. **Reports › Account detail:** company, account, month: opening balance, each line (date, journal number, hotel, memo, debit, credit), running balance, closing.

## Acceptance criteria

### Main path
- **One journal per hotel per business date:** source `night_audit`, the hotel's company as of that date's day close, date = the business date, hotel on every line. Unique on (company, hotel, business date) for source `night_audit` in the database, so a retry or a second job finds it and does nothing.
- **The job:** pg-boss `ledger.post-day`, queued after the roll's transaction commits (never inside it; a failure never blocks the audit), keyed by hotel and date (singleton key). Retries with backoff. It needs `finance` on for the group; with `finance` off nothing is queued.
- **Lines** (all NGN), built from the day close figures and that date's rows:
  - **Revenue:** credit each charge code's net (net + rounding) to its mapped income account, with the code's department; reversals (corrections) debit the same accounts.
  - **Taxes and service charge:** credit each tax line's amount to the tax's mapped payable account (service charge payable, VAT payable, consumption tax payable).
  - **Guest ledger:** debit the gross of charges posted to folios, credit the gross of folio payments, to the guest ledger control account.
  - **Payments:** debit each method's NGN amount in (credit out) to the method's mapped account for that hotel: cash, bank (transfers to the bank account), POS terminal clearing (by terminal where the payment names one), Paystack clearing. Method `city_ledger` debits the city ledger control instead.
  - **Deposits:** the change in deposits held (this close's `depositsHeld` less the previous close's) moves between guest ledger and the deposits control account.
  - **City ledger:** invoices issued that date: debit city ledger control, credit guest ledger (the settlement); receipts that date: debit the bank account's mapped account, credit city ledger control.
  - **POS bills paid at the outlet** (not posted to a room): **read from their payments.** The job reads the checks paid at the hotel on that business date (status `paid`, with payments on the check), crediting each line's net to its charge code's income account and each tax in the check's tax snapshot to its payable, while their payments debit as above. Each bill balances on its own (lines + taxes = payments), so the day close stays `schemaVersion` 1. Bills posted to a room are already folio charges and are not read twice.
- **Suspense:** any line whose charge code, tax, payment method, terminal or bank account has no mapping posts to the company's Suspense account, memo naming what is unmapped. Any rounding difference left after the lines (which should be zero) also goes to Suspense, never dropped. The journal always balances (brick 1's database check).
- **Suspense banner:** on the Ledger page, when Suspense has a balance: "₦{balance} in suspense · map {N} charge codes" (N = distinct unmapped items behind it; "charge code" or "charge codes" as N; payment methods and taxes counted too, the copy says "items" if any non-charge-code is among them: "map 3 items").
- **Backfill:** when `finance` is first switched on for a group (and for a company added later), a job posts every closed business date since each company's go-live, oldest first, per hotel. The same job runs for the demo. Dates already posted are skipped.
- **Locked months:** a night audit journal is never dated in a locked month. If the business date's month is locked, the journal is not posted and an exception `ledger_post_blocked` names the hotel and date; reopening the month and re-running the job posts it.
- **Corrections after audit** are folio reversals on the current business date (as now), so they land in that date's journal. Closed journals never change.
- **Numbering, append-only, reversal:** as brick 1. A night audit journal can't be edited, discarded or reversed in this brick.
- **P&L report** (`profit_and_loss`): company, hotel or all, month. Rows: income and expense accounts grouped by USALI department, then undistributed and fixed; columns month and year to date (year = calendar year); totals for revenue, departmental profit, and net. Lines without a hotel (manual journals) count only in the company total. PDF and CSV as other reports.
- **Account detail report** (`account_detail`): company, account, month: opening, lines, running balance, closing.

### Organization isolation
- Journals, lines and reports carry `organizationId` from the session; the job carries the organization in its payload and checks it against the hotel. Another group's ids give "not found" (tested).

### Property scoping
- Journals, trial balance, account detail and the Suspense banner need `ledger.view` and access to every active hotel of the company (brick 1's rule).
- **P&L (⚑ 4):** `report.view` holders with `pnl.view` see it for the hotels they can access; a member limited to some hotels sees only those, never the company total or another company. Finance and the owner see all.

### Permissions, limits and approvals
- New permission `pnl.view` (GM, finance, owner, group admin). `ledger.view` unchanged (finance, owner, group admin).
- Night audit journals need no approval: the day close is the control.
- Nothing new is sensitive: no limits or approvals.

### Audit events
- `journal.posted` with source `night_audit`, hotel and business date (actor: system, the job). `ledger.backfilled` with the company and date range.

### Leakage exceptions
- `ledger_post_blocked` (locked month). Suspense is shown on the Ledger page, not as an exception.

### Offline behaviour
- Reports and the Ledger page need a connection (standard offline state). The job runs on the server; offline audits post when they sync and roll.

### Business date
- The journal date is the hotel's business date being closed. Corrections land on the date they're posted.

### Tax lines
- Taxes post from their stored tax lines (folio postings, POS check snapshots), never recalculated. Statutory values stay To verify data, unchanged.

### Foreign currency
- NGN only. Foreign cash posts at its NGN amount (`amountNgn`).

### Availability locking
- Not relevant.

### Empty, error and edge cases
- No closed dates yet: Journals shows brick 1's empty state.
- Suspense zero: no banner.
- A hotel moved to another company: each date posts to the company in that date's day close.
- P&L for a month with nothing posted: "Nothing posted for {Month} yet."
- GM without the hotel picked: the P&L picks their only hotel, or asks to pick one.

## Behind the scenes
- **Folio postings / POS:** read only; nothing new written.
- **Night audit:** after the roll commits, queue `ledger.post-day`. The day close is unchanged (`schemaVersion` 1).
- **Ledger:** source `night_audit`, a unique index for one per hotel and date, the posting service, Suspense banner query, P&L and account detail reports.
- **Jobs:** `ledger.post-day` (per hotel and date), `ledger.backfill` (per company, on first switch-on).
- **Notifications:** none.

## UI copy
Follow `ux-writing`. **Night audit** (source), "Created by night audit", "₦{amount} in suspense · map {N} charge codes", **Map**, **P&L**, **Account detail**, **Month**, **Year to date**, "Nothing posted for {Month} yet."

## Out of scope
- allocation, credit notes, WHT (brick 3); bank reconciliation (brick 4); anything from bricks 3 onward
- moving Suspense balances automatically after mapping (a manual journal does it)
- balance sheet, cash flow, budgets, consolidation, FX
- service charge distribution (payroll, brick 13)

## Tests
- Service: one journal per hotel and date, idempotent under a retry and two concurrent jobs; balances for a day with rooms, POS posted to room, a POS bill paid at the outlet, a correction, a deposit, a settlement to the city ledger and a receipt; unmapped charge code and payment method go to Suspense; locked month blocks with `ledger_post_blocked`; backfill posts every closed date since go-live and skips posted ones; `finance` off queues nothing; P&L by department month and YTD; GM sees own hotel only, no company total; account detail running balance; cross-organization access; golden thread hop 8's lines.
- e2e (desktop and phone): Ledger shows the Suspense banner and a night audit journal; P&L for November; Tunde's P&L shows only Kora Victoria Island.
- Accessibility lines for the P&L and account detail reports, light and dark.

## Demo seed
For every Kora company: a night audit journal for every closed business date since go-live (via the backfill), with one charge code left unmapped so Suspense shows a balance and the banner. A one-off `apps/api/src/seed/ledger-posts-once.ts` does the same on an already-seeded database, idempotently.
