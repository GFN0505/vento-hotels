# Chart of accounts, opening balances and journals

- **Status:** built (Stage 5 brick 1, 13 Dec 2026; approved in the Stage 5 plan, owner 13 Dec 2026, ⚑ 1, 2, 3 and 5 as recommended)
- **Stage:** 5 (brick 1 of `stage-5-plan.md`)
- **Module:** Finance
- **Walkthroughs:** `docs/journeys/going-live.md` (a short step: load the ledger's opening balances); `00-golden-thread.md` Stage table only. Kunle's "closing November" walkthrough comes with brick 2.
- **Screens:** #15 Ledger and journals (`Journals`); chart of accounts, account mapping and months: pattern (built from `Journals` and the Settings list pattern, recorded in `docs/design/CHANGES.md`); Trial balance on the #35 report viewer.
- **Decisions:** 0004 (append-only ledger), 0021 (`finance` switch), 0027 (approvals), 0036 (closed dates), 0040 (Stage 5 choices).

## Problem
A Nigerian hotel company keeps its books in Sage, QuickBooks or Excel, apart from what its hotels record. Before Vento can post each day to a ledger (brick 2), each company needs a ledger to post to: accounts, a map from what the hotels record to those accounts, the balances it brings from the old system, a way to post accruals and depreciation by hand with a second pair of eyes, and months that stop changing once reviewed.

## Persona and job
- **Finance** (Kunle), at go-live and monthly, on a laptop: renames and adds accounts, maps charge codes and payment methods once, imports the old trial balance, drafts manual journals, locks a month after review, reads the trial balance.
- **Owner** (Adaeze): approves manual journals, reopens a locked month with a reason, reads the trial balance.

## Success looks like
- A company has a working chart the moment `finance` is on, with no setup typed.
- An old trial balance loads in one import, balanced, and its control accounts agree with Vento's city ledger and deposits.
- No manual journal posts without a second person; no locked month changes without the owner and a reason, and both show on the owner's report.

## User flow
1. Kunle opens **Finance › Ledger** (behind `finance`), company **Kora Hospitality Ltd**. Tabs: **Journals**, **Chart of accounts**, **Mapping**, **Months**.
2. **Chart of accounts:** about 60 accounts, grouped by type, each with number, name, type and optional USALI department. He renames "Sundry income" and adds "6420 Generator maintenance" (expense, `maintenance`). He archives an unused account.
3. **Mapping:** each charge code, tax, payment method (per hotel), bank account and POS terminal of the company shows the account it posts to, prefilled from the seeded chart; he changes one. Unmapped items show "Not mapped · posts to Suspense" (brick 2 uses this).
4. **Opening balances:** in **Settings › Import**, kind **Ledger opening balances**, company and as-of date, upload the template (account number, debit, credit). Preview shows the balance check and the control account check; Apply posts one opening journal. Undo within 24 hours, as other imports.
5. **Journals:** **New journal**: date, memo, lines (account, optional hotel, department, debit or credit). The footer shows the difference until it balances. **Submit for approval** asks finance or the owner (not Kunle). Adaeze approves from her inbox with her PIN; the journal posts with its number `JE-KHL-26-11-0001`.
6. **Reverse** a posted journal: a reason and a date in an open month; posts a reversing journal linked to it.
7. **Months:** October **Locked**, November **Open**. Kunle locks November after review (confirm). Only Adaeze sees **Reopen**, with a reason.
8. **Reports › Trial balance:** company and month; each account's opening, debits, credits and closing; totals that balance.

## Acceptance criteria

### Main path
- **Account:** per company (entity). Number (4 digits, unique per company), name (2–80, unique among active accounts of the company), type `asset | liability | equity | income | expense`, optional department (DOMAIN's list), optional system role (e.g. `suspense`, `city_ledger_control`, `deposits_control`, `retained_earnings`) that can't be archived or retyped. Archived, never deleted; an account with lines can't change type. An archived account can't be used on a new line.
- **Seeded chart:** a Vento hotel chart of about 60 accounts, numbered by type (1xxx assets, 2xxx liabilities, 3xxx equity, 4xxx income, 5xxx–7xxx costs and expenses), following USALI departments. Created for every company when `finance` is first on for the group (and for a company added later), idempotent. Includes Suspense.
- **Mapping:** per company: charge code → income account; tax → payable account; payment method (per hotel) → clearing or cash account; bank account → bank account; POS terminal → clearing account; city ledger and guest deposits → control accounts. Prefilled from the seeded chart by name, editable. A mapping must point to an active account of the same company and a sensible type (a tax to a liability, a payment to an asset).
- **Journal:** per company, a date, a memo (up to 200), a source (`manual`, `opening`, `reversal`; brick 2 adds `night_audit`), and at least two lines. Each line: account, optional hotel (of that company), optional department, debit or credit (one, positive, `numeric(14,2)`), optional line memo. A database check keeps every posted journal balanced (sum of debits = sum of credits).
  - **Numbering:** gapless per company per month, given when the journal posts: `JE-{company invoice prefix}-{YY}-{MM}-{nnnn}` (`JE-KHL-26-11-0001`; the design's `KH` is the company prefix in the demo).
  - **States:** `draft → pending_approval → posted`, or `rejected` (back to draft) / `discarded` (draft only). Posted journals and their lines are append-only; a correction is a reversing journal (each line's sides swapped), linked both ways, with a reason. A journal is reversed once.
  - **Date (⚑ 3):** a company document date, which must fall in an open month, not after the latest business date of the company's hotels. Checked when drafted and again when posted.
- **Opening balances:** import kind `ledger_opening_balances` on the Stage 1 data import framework: one company, an as-of date, rows of account number, debit, credit. Refused unless it balances, every account exists and is active, the company has no other opening journal, and the as-of date's month is open. The city ledger control account must equal the company's city ledger opening balances and the deposits control account the deposits held at the as-of date, or the preview names the difference and Apply is refused. (Stock's control check joins with brick 9, which brings stock.) Applying posts one journal of source `opening` (no approval: the import's preview and undo are the control); undo within 24 hours reverses it.
- **Months:** per company, `open → locked`; a month with no row is open. Lock needs `period.lock`; reopen only the owner, with a reason. No journal, reversal or opening balance can be dated in a locked month. A month can't be locked while an earlier month is open, or while a journal dated in it waits for approval.
- **Trial balance:** a report in the viewer (`trial_balance`): company and month; per account with activity or a balance, opening balance, debits, credits and closing, by type, with totals that balance. Income and expense balances before the year start roll into retained earnings for the opening column. PDF and CSV as other reports.
- **Switch:** all of it behind `finance`; when off, the nav hides and the server refuses (`FEATURE_OFF`).

### Organization isolation
- Accounts, mappings, journals, lines and months carry `organizationId` from the session. Another group's ids give "not found" (tested).

### Property scoping
- The ledger is company data. Reading and acting need access to every active hotel the company owns (the existing `COMPANY_ACCESS_REQUIRED` rule), so an Ikeja-only member sees no ledger (tested). A line's hotel must belong to the journal's company.

### Permissions, limits and approvals
- `ledger.view` (finance, owner, group admin): chart, mapping, journals, months, trial balance. The GM's P&L view comes with brick 2.
- `ledger.setup` (finance): chart, mapping, opening balances import.
- `journal.post` (finance): draft, submit, reverse. Every manual journal and reversal needs an approval (kind `manual_journal`, approvers finance, group admin, owner), never by its drafter; no amount limit. Approved from the inbox with the approver's PIN.
- `period.lock` (finance) locks; reopening is the owner's only, with a reason.
- All need a personal sign-in and a connection (refused in a PIN session).

### Audit events
- `ledger_account.created`, `.updated` (before/after), `.archived`; `ledger_mapping.updated` (before/after); `journal.drafted`, `.submitted`, `.approved`, `.rejected`, `.discarded`, `.posted`, `.reversed` (reason); `ledger_opening.imported`, `.undone`; `period.locked`, `period.reopened` (reason).

### Leakage exceptions
- `manual_journal` for every posted manual journal or reversal, and `period_reopened` for every reopen. Company-only exceptions (⚑ 3) go in a short company section of the next owner's report ("Kora Hospitality Ltd"), only to readers who can see every hotel of that company, once per reader.

### Offline behaviour
- Needs a connection. The page shows the standard offline state; nothing is queued.

### Business date
- Journals carry a document date, not a business date (⚑ 3). It can't be later than the latest business date of the company's hotels, and can't fall in a locked month.

### Tax lines
- Not relevant: manual journals carry no tax lines. Tax mapping only names the payable account brick 2 posts to. Statutory values stay To verify data, unchanged.

### Foreign currency
- NGN only (FX revaluation is out of Stage 5).

### Availability locking
- Not relevant.

### Empty, error and edge cases
- Finance off: no nav; direct links show "Finance isn't switched on for your group."
- No journals: "No journals yet. Post an accrual or depreciation as a manual journal."
- Unbalanced: "Debits and credits differ by ₦{difference}."
- Locked month: "{Month} is locked. Ask the owner to reopen it."
- Own approval: refused as everywhere.
- Archived account on a line: "{account} is archived."
- Opening import: names each bad row; "Already loaded: Kora Hospitality Ltd has opening balances (JE-…). Undo them first."

## Behind the scenes
- **Folio postings / Night audit:** none. Automatic posting from the day close is brick 2.
- **Ledger:** this brick creates it: accounts, mapping, journals (manual, opening, reversal), months, trial balance.
- **Jobs / Notifications:** none new; approvals use the existing inbox notifications.

## UI copy
Follow `ux-writing`. **Ledger**, **Chart of accounts**, **Mapping**, **Months**, **New journal**, **Submit for approval**, **Reverse**, **Lock {month}**, **Reopen {month}**, **Trial balance**; "Not mapped · posts to Suspense".

## Out of scope
- posting from night audit, POS or the city ledger (brick 2); P&L (brick 2)
- recurring journals, budgets, a year-end close wizard (⚑ 2)
- importing another chart's structure (⚑ 1)
- FX, intercompany, consolidation
- balance sheet and cash flow (Stage 6)

## Tests
- Service: seeded chart idempotent per company; account rules (unique number, archive, type locked with lines); mapping type rules; journal balance (service and database check); numbering gapless per company and month; draft → approval → posted, own approval refused; reversal once with reason; locked month refuses journals, reversals and imports; lock order and pending-approval rule; only owner reopens with reason; opening import balance, duplicate and control checks, undo; trial balance totals and retained earnings roll; Ikeja-only member refused; cross-organization access; `finance` off refused; audit events and exceptions.
- e2e (desktop and phone): draft and submit a journal; approve as another person; lock a month; open the trial balance.
- Accessibility lines for the Ledger tabs and the trial balance, light and dark.

## Demo seed
For Kora Hospitality Ltd, Kora Hotels Abuja Ltd and Kora PH Ltd: the hotel chart, mapped; opening balances as of each company's go-live, agreeing with the seeded city ledger opening balances and deposits; October locked, November open. For Kora Hospitality Ltd, one manual journal "Accrue November security contract ₦3,250,000.00" drafted by Kunle and waiting for Adaeze's approval. A one-off `apps/api/src/seed/ledger-once.ts` adds the same to an already-seeded database.
