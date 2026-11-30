# 0036 · Night audit is run by a person from 23:00 and freezes a day close; the ledger posts from day closes in Stage 5

- **Date:** 2026-11-30
- **Status:** accepted
- **Spec:** [stage-1-night-audit.md](../specs/stage-1-night-audit.md) (brick 13)
- **Amends:** [0006](0006-business-date-and-night-audit.md) for hotels not yet live

## Context
Decision 0006 says the business date moves only at night audit, and that the audit posts to the ledger. Building it in Stage 1 left four questions, which the owner answered on 30 Nov 2026, each as recommended (spec, owner decisions 1–4). Every night has decisions a job can't make (no-shows, waivers, guests who should have left, drawers left open), so an automatic run would stop at the first one. The ledger itself is Stage 5: a chart of accounts needs each group's accountant to map it, and nobody reads the books until then. And a hotel in setup has no audits to run, yet its opening balances and its first day need a date.

## Decision
- **Run by a person, from 23:00.** Night audit never runs by itself. It opens from 23:00 on the business date in the hotel's time zone, a fixed rule with no setting; when the date is behind the calendar it opens at once and each day closes in turn. One run per hotel per business date (`night_audit_runs`, unique on hotel and date), resumable after an interruption. Local development and the browser tests lift the time rule with `NIGHT_AUDIT_ANY_TIME=true`, which the API refuses at start-up in production.
- **A frozen day close instead of a ledger in Stage 1.** The roll writes one `day_closes` row per hotel per business date, in the same transaction that moves the date: the owning company and its VAT registration that day, rooms and occupancy, revenue before taxes by department and source, tax lines by tax and rate version, payments and refunds by method, city ledger and deposits held, and balances brought forward, movement and carried forward. Counts only, no guest personal data, with a `schemaVersion`. The table is insert-only (`vento_forbid_update_delete()`); a later mistake is a correction on a later date. No chart of accounts or journals until Stage 5, which posts one balanced journal per company per day from the day closes.
- **Reconciliation is the guard until Stage 5.** For guest folios, deposits held and the city ledger, brought forward (the previous day close's carried forward, or the opening balances on the first close) plus the day's movement must equal carried forward computed from the postings, payments, invoices and receipts. A mismatch fails the roll: the date doesn't move, the run is interrupted (`DAY_CLOSE_NOT_BALANCED`) and finance and the owners are emailed.
- **Before go-live the business date follows the calendar.** While a hotel has never completed a night audit (`live_since` null), a pg-boss job every 15 minutes moves its business date forward to the hotel's calendar date once the local time is 06:00 or later (`property.business_date_followed`). Nothing else happens on those days. The 06:00 move lets a first audit run at 01:00 still close the day it belongs to.
- **The first night audit is the go-live.** It closes the go-live day like any other night and sets `live_since` to it. From then on only night audit moves the date (0006 unchanged).
- **Opening balances are as of the start of the first business date** (the old system's last close) and are the first day close's brought forward.

## Consequences
- The figures for a closed day never change, so the owner's report, brick 15's reports and the Stage 5 ledger read the same numbers. Postings, payments, invoices and receipts are already append-only and dated, so Stage 5 can build the books for every day since go-live; the day close freezes what can't be rebuilt later (who was in house, deposits held, the owning company that day).
- If nobody runs the audit, the date stays and the top bar stays amber; the next audit opens at once and catches up one day at a time.
- Setup days need no audits and show no amber date; the first audit's date and the opening balances' as-of date agree with the old system's last report.
- The reconciliation only fires on a defect, but when it does no date moves until someone fixes it.
- `day_closes` carries a `schemaVersion`, so Stage 5 and later reports must read every version written since go-live.

## Alternatives considered
- **An automatic run at a set time:** stops at the first no-show or open drawer, and closes days nobody looked at.
- **A per-hotel audit time setting:** one more setting to look after for no gain; the fixed 23:00 stops an accidental afternoon close.
- **A chart of accounts and journals now:** delays the pilot until each group's accountant maps accounts, for books nobody reads before Stage 5.
- **Compute closed days' figures live from postings:** they'd shift with every late correction, and the state at the close (who was in house, deposits held) can't be recomputed.
- **Keep a manual date before go-live, or require audits during setup:** practice days would need audits nobody runs, and the date would sit amber for weeks.
