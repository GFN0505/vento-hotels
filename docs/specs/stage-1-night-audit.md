# Night audit

- **Status:** built (Stage 1 brick 13, 2026-11-30; owner decided all four open questions on 30 Nov 2026, each as recommended). As built: closing someone else's shift is brick 9's `cash.submitCount` and `cash.close` with an extra `closeOtherReason` field (no separate procedure), offered from the Checks row and from the shift sheet on Cash › Shifts; local development (the API's dev script) and the browser tests (Playwright config) set `NIGHT_AUDIT_ANY_TIME=true` so the audit can be run during the day; decision 0036 records the night audit rules. Owner, 30 Nov 2026: closing someone else's shift is for the GM and finance only (owner and group admin keep it), not front desk. Differences from this spec: the business date's "only forward" rule is enforced in code (one day per completed audit under the hotel lock), not by a database trigger, because the demo seed and tests place history by moving dates; the bulk no-show doesn't tag brick 6's events with `source: 'night_audit'`; the summary is an A4 browser print, like the folio print, not a `@react-pdf` file; the approver list for a difference on someone else's shift refuses the shift's own person at close; the demo seed closes D − 1 at every hotel but leaves tonight as the morning demo leaves it (see `docs/journeys/README.md`), so the clean 3-click night is at Kora Abuja; there is no ⌘K entry yet (no command palette).
- **Stage:** 1 (brick 13 of the plan in [stage-1-plan.md](stage-1-plan.md)). Depends on brick 1b (hotel switch, the shared `PickHotel` panel), brick 3 (tax rules in force per night, `rulesByNight`, the To verify state), brick 5 (approvals and their expiry), brick 6 (Mark no-show, its penalty and waiver, Modify dates), brick 7 (room status service, out-of-order periods), brick 8 (Front desk lists, check-in), brick 9 (cashier shifts), brick 10 (`postRoomNight` and `room_night_charges`, decision 0033; check-out; settled folios), brick 11b (Paystack payment requests), brick 12 (routing to the company Folio B, `ensureCompanyFolio`, city ledger invoices and receipts). Feeds brick 14 (group stays post the same way), brick 15 (every core report reads the day close), brick 16 (the owner's daily report is queued when a day closes), brick 17 (opening balances are "brought forward" in the first day close), Stage 5 (the ledger per company posts its journals from the day closes).
- **Module:** Reservations & Front Desk (`docs/PRODUCT.md` module 1: "night audit") and Finance (module 7: "night audit, cashier shifts").
- **Walkthroughs:** `night-audit.md` (all steps, "What can go wrong", "Becomes tests", Open questions), `going-live.md` step 13 and its open questions on the first business date and the opening balances as-of date, `front-desk-morning.md` (folio header, check-out), demo world in `docs/journeys/README.md`. Listed under "Changes needed in walkthroughs".
- **Screens:** Night audit wizard (#15): `NightAudit.dc.html` (prop `step`: `checks`, `done`), `NightAuditBefore.dc.html` (the checks step), `NightAuditAfter.dc.html` (done). No phone, empty, error or offline variants exist: this brick takes the look of the Cash page's states (`CashEmpty`, `CashError`, `CashOffline`) and writes its own words. The no-shows and posting steps and the printed summary have no design (patterns: the checks list, #31 no-show dialog, the `printing` skill's A4 layout; ui-designer to check).
- **Decisions:** `0004-money-folios-and-ledger.md`, `0006-business-date-and-night-audit.md` (amended by 0036 for hotels not yet live), `0009-offline-first-operations.md` (night audit is not on the offline allow-list), `0021-feature-switches.md` (behind `front_desk`), `0027-approvals.md` (expiry at the close), `0028` (waivers in the approver's transaction), `0032-prices-include-taxes-by-default.md`, `0033-room-nights-post-once.md`, `0035-invoices-numbered-per-company.md`. **New record with the build: [0036](../decisions/0036-night-audit-freezes-a-day-close.md) (accepted) · Night audit is run by a person from 23:00 and freezes a day close; the ledger posts from day closes in Stage 5** (see "Behind the scenes › Ledger" and owner decisions 3 and 4).

## Problem
Every night someone has to close the hotel's day, and today that's where money disappears quietly: the auditor forgets to charge a room, charges one twice after the system hangs, lets a "no-show" sleep for free, or rolls the date with a cashier's drawer still open. The next morning nobody can say what the day actually was, because the figures keep changing as people post late. The night auditor needs one screen that tells him what is still open (arrivals who never came, guests who should have left, drawers not counted), lets him fix each in a click, then charges every in-house room exactly once with that night's taxes, freezes the day's figures, and moves the business date on, even if the internet drops halfway.

## Persona and job
- **Night auditor** (Ibrahim Musa, `front_desk` on the night shift, FD-VI-02 PIN session or his own sign-in, Kora Victoria Island): runs it once a night, between 23:00 and 02:00, on the front desk PC, with phone calls in between. Must finish in under 15 minutes on a normal night.
- **GM** (Tunde Bello): runs it himself on a night without an auditor; approves waivers and cash differences from his phone; reads last night's summary at 07:30.
- **Finance** (Kunle Ade): runs it at small hotels where finance closes the day; reads the day closes; corrects postings from closed dates (brick 10's correction).
- **Owner** (Mrs Adaeze Okafor): wants to know each morning that every hotel closed, when and by whom, and to trust that the figures for a closed day never change (brick 16 sends them).

## Success looks like
- **A clean night in 3 clicks:** open Night audit (1), **Run night audit for 25 Nov** (2), confirm (3). With fixes: each fix link reaches its record in 1 click, each fix in 3 clicks or fewer (journey target).
- **Exactly one** unreversed room-night charge per stay night, whoever posts it (audit, check-out, a retry, a resumed run, two auditors at once): the decision 0033 index, tested by killing the job mid-step and resuming, by running posting twice, and by a check-out racing the audit (200-run race test).
- **Zero** in-house stays left with an uncharged night when a date closes (checked inside the roll transaction; the roll refuses otherwise).
- **Zero** changes to a closed day's figures: the day close is insert-only (trigger refuses update and delete); later mistakes appear as corrections on a later date.
- **Zero** business dates moved backwards or skipped: the date moves only forward, one day per completed audit, under the hotel row lock.
- Posting 120 rooms with tax lines and closing the day: **under 30 seconds** on the server (journey target).
- **Every** shift closed for someone else, and every waived no-show penalty, reaches the owner's daily report with names (tests).

## User flow
Kora Victoria Island, calendar Thu 26 Nov 2026 00:30, business date still Wed 25 Nov 2026. Ibrahim's own shift 1 of 25 Nov is open on Desk 2 (₦20,000.00 float). As seeded: 2 arrivals not checked in (VI-2611-0391, VI-2611-0405), 1 departure not checked out (room 611), Chiamaka Eze's shift 1 on Desk 1 still open since 06:55. Totals with taxes (₦15,300,000.00) are illustrative: the seed's tax configuration decides them; room revenue before taxes (₦13,515,000.00) and the room counts are the walkthrough's.

**A. Checks (00:30)**
1. **Night audit** in the sidebar (Front office) or ⌘K "Night audit" (click 1). Page "Night audit · business date 25 Nov 2026", eyebrow "Kora Victoria Island", subtitle "Opens from 23:00 · not started". Steps on the left: **Checks · No-shows · Post room & tax · Reports · Roll business date**.
2. **Checks before posting** (live, re-read every 10 seconds and on focus):
   - rose "1 departure not checked out · 611 · Ama Owusu · due out 25 Nov · balance ₦0.00" → **Check out or extend**
   - rose "1 cashier shift not closed · Desk 1 · Chiamaka Eze · open since 06:55" → **Close for Chiamaka**
   - amber "2 arrivals not checked in · decided in step 2"
   - amber "2 approvals waiting will expire when 25 Nov closes" (no action)
   - emerald "Taxes in force on 25 Nov: service charge 10%, VAT 7.5%, Lagos consumption tax 5%"
   - emerald "Your shift stays open through the audit · Desk 2 · shift 1"
   - Aside **Will post in step 3 · 85 rooms**: Room revenue (before taxes) ₦13,515,000.00, Meals in the rate ₦…, Service charge, VAT, Lagos consumption tax, **To folios** (To guest folios ₦… · To company folios ₦…). "Postings are dated business date 25 Nov 2026 even though the calendar shows 26 Nov." Footer "2 checks block the audit" and **Continue to no-shows** (disabled).
3. **Check out or extend** on 611 opens the existing check-out sheet over the wizard (brick 10): ₦0.00, **Check out** (2 clicks). Toast "611 checked out. Room is vacant and dirty." The row turns emerald.
4. **Close for Chiamaka** opens brick 9's close in "for someone else" mode: **Why is Chiamaka Eze not closing it?** (required, e.g. "Left at 15:10 without closing"), Ibrahim counts Desk 1 blind, submits, sees expected, gives a reason for any difference, keeps the float, bags the rest (as brick 9; over his ₦5,000.00 limit Tunde approves from his inbox). Toast "Chiamaka Eze's shift 1 closed by you · balanced". The row turns emerald.
5. **Continue to no-shows** (now enabled).

**B. No-shows (00:40)**
6. "2 arrivals for 25 Nov not checked in": each row shows reservation number, guest, room type, room (or "No room"), guarantee and deposit held, and the penalty its terms give ("No-show penalty First night · ₦147,000.00 · paid from the ₦147,000.00 deposit"). Row actions: **Check in** · **Change dates** · **Mark no-show**.
7. VI-2611-0405 (guest's flight cancelled): **Mark no-show** opens brick 6's dialog; Ibrahim ticks Waive the penalty, reason "Flight cancelled, guest called 21:30", asks Tunde (inbox). The row reads "No-show · waiver asked of Tunde Bello".
8. **Mark 1 as no-show** (the rest, click 1) → "Mark 1 arrival as no-show? VI-2611-0391 · Standard Queen · penalty ₦147,000.00, paid from the deposit. Every night is released." → **Mark 1 no-show** (click 2). Toast "1 arrival marked no-show".
9. Step 2 shows "Every arrival for 25 Nov is decided." and **Continue to posting**.

**C. Run (01:00, 2 clicks)**
10. Step 3 repeats the preview with the routing split ("Mr Mensah · 502 · ₦180,000.00 → Folio B · Acme Energy Ltd" in the expandable company list) and **Run night audit for 25 Nov** (click 1).
11. Confirm: "Close 25 Nov 2026 at Kora Victoria Island? Vento posts 85 room nights (₦15,300,000.00 with taxes) to their folios, files the day's figures and moves the business date to 26 Nov 2026. Charges can't be unposted afterwards; mistakes are corrected on a later date." → **Run audit and close 25 Nov** (click 2).
12. Progress: "Running night audit for 25 Nov 2026… Posting room charges · 40 of 85". Steps 3, 4 and 5 tick in turn. The desk can take payments and post charges meanwhile; check-ins, check-outs and arrivals for 25 Nov wait about a minute.
13. Done: "Night audit complete for 25 Nov 2026!" · **Business date is now 26 Nov 2026** · "Posted ₦15,300,000.00 room and tax to 85 folios · 1 no-show charged · 1 waived · closed 01:01 by Ibrahim Musa". Figures card: Occupancy 71% (85 of 119 available) · ADR ₦159,000.00 · RevPAR ₦113,571.43 · Revenue ₦… · Payments ₦… by method. **Print summary** (A4) and **Back to front desk**. The top bar on every device at the hotel shows "Business date 26 Nov 2026" within a minute.

## Acceptance criteria

### Main path
**What this brick delivers**
1. The **Night audit** page (hotel page) with the five steps, live checks with fix links, the no-show step with a bulk action, the posting preview, one Run with a confirm, live progress, resume after interruption, and the done state.
2. The **run** on the server: re-checks, posts every in-house night of the business date (and any older night not yet charged) through `postRoomNight` to the routed folio, closes settled folios, expires approvals of the date, sets rooms back in service to dirty, applies a scheduled owning-company or VAT change, freezes the **day close**, rolls the business date, marks the hotel live on its first audit. One pg-boss job per run, resumable, idempotent.
3. **Close a cashier shift for someone else** (absent cashier), on brick 9's close.
4. The **night audit summary**: a one-page A4 print of the day close.
5. Pre-go-live business date rule (decision 0036), the time the audit opens, the desk's short wait while a run posts, demo seed, owner's review steps.

**When it can run**
- For the hotel's current business date D only, once (unique run per hotel per business date). Never for an archived hotel (`PROPERTY_ARCHIVED`); archiving is refused while a run is not completed.
- **Opens from 23:00 on D** in the hotel's time zone (a fixed rule, not a setting, owner decision 1). Before then the page shows the checks and preview read-only and "Night audit for 25 Nov opens at 23:00." with Run disabled. If the business date is behind (nobody ran last night), it opens at once and says "Business date 23 Nov is 3 days behind the calendar. Close 23 Nov first; each day closes in turn." Development and tests lift the rule with `NIGHT_AUDIT_ANY_TIME=true` (`.env.example`; set by the API's dev script and the Playwright config; refused at start-up when `NODE_ENV=production`).
- **Manual only** (owner decision 1): no automatic run. Nothing happens if nobody runs it; the business date stays, the top bar stays amber, and brick 16's report says "Night audit for 25 Nov hasn't run."

**Checks** (computed on the server for the hotel and D, every read; nothing is stored until Run)
| Check | Rule | Blocks? | Fix (1 click to the record) |
|---|---|---|---|
| Departures not checked out | `checked_in` stays with departure ≤ D | yes | **Check out** (brick 10's sheet) or **Extend** (brick 6's Modify with departure + 1 night prefilled) |
| Cashier shifts not closed | shifts `open` or `counted` at the hotel, except the shifts of the person running the audit | yes | **Close shift** (own person, brick 9) or **Close for {name}** (below) |
| Taxes | at least one tax or charge in force on D for the hotel, and on the hotel's **first** audit none in force **To verify** (brick 3) | yes | "Ask finance to verify the rates" → Settings › Taxes (for `finance.setup`; others see the text only) |
| Arrivals not checked in | `confirmed` stays arriving on or before D | yes, in step 2 | step 2 |
| Approvals waiting | approvals `pending` or approved-unused asked on D at the hotel | no | none: "will expire when 25 Nov closes" |
| Paystack payments waiting | payment requests `waiting` at the hotel | no | none: "If paid after the audit, it lands on 26 Nov." |
| Your shift | the runner's own open shift | no (emerald) | none |
| Taxes in force | the rules that will price D's nights | no (emerald) | none |
- A blocking row is rose with a count and names; a note is amber; done is emerald. Never colour alone: each row has its icon and words.
- **Continue to no-shows** is enabled when no step-1 check blocks; **Continue to posting** when no arrival is left. When steps 1 and 2 are both clear on opening, the Checks step's primary is **Run night audit for 25 Nov** at once (steps 2 and 3 show ✓ "Nothing to decide"), so a clean night is 3 clicks.
- Room discrepancies (Stage 2) and open POS bills (Stage 3) join this table with their stages; the design's "device has unsynced actions" row waits until devices report their outbox (Out of scope).

**No-shows (step 2)**
- Lists every arrival not checked in (above), oldest arrival first, with reservation number, guest name, room type, room or "No room", source, guarantee, deposit held, and the penalty under its stored terms (brick 6's figure, "No penalty · not guaranteed" otherwise), and the reservation's latest note (truncated, full in a tooltip).
- Row actions reuse existing services and dialogs, unchanged: **Check in** (brick 8, the guest is at the desk), **Change dates** (brick 6 Modify; e.g. arriving tomorrow), **Mark no-show** (brick 6 dialog with the waiver), and ⋯ **Cancel** (brick 6).
- **Mark {n} as no-show** marks every remaining row with its terms' penalty, no waivers (a waiver is always one at a time, with a reason). One confirm lists each reservation and penalty. Each stay goes through brick 6's no-show service in its own transaction, with `source: 'night_audit'` on its events; a row that fails (changed meanwhile) stays with its message ("VI-2611-0420 was checked in by Chiamaka at 00:41.") and the rest are marked. Needs `reservation.manage`.
- No arrival is ever marked by the audit without someone pressing a button.

**Run** (`nightAudit.start`, `night_audit.run`)
- Takes an idempotency key; the server re-runs every blocking check under the hotel row lock. If any fails: refused, nothing saved, the wizard refreshes and says what changed ("1 arrival not checked in: VI-2611-0420, booked at 01:02. Decide it, then run."). If a run for D exists: running → "Night audit for 25 Nov is already running (Ibrahim Musa, FD-VI-02)." and the page shows its progress; completed → "25 Nov 2026 was closed at 01:01 by Ibrahim Musa."
- Creates the **run** (status `posting`) and queues `night_audit.run` (data: run id; one job per run). From here the run is the server's: closing the browser, a power cut on the PC or the internet going down changes nothing.
- **While a run is actively `posting`** (not once it stops, coordinator's decision of 30 Nov 2026: a stopped run doesn't hold the desk; Resume re-scans and the roll re-checks under the hotel lock, and decision 0033's key keeps each night charged once) the hotel refuses, with `NIGHT_AUDIT_CLOSING`, anything that changes who sleeps in the house on D: check-in, walk-in, check-out and its reversal, check-in reversal, Mark no-show, Modify or Cancel of a stay with a night on D, room moves on D, and new bookings arriving on D. Payments, deposits, desk charges, voids and everything for later dates keep working on D. Copy: "Night audit is closing 25 Nov. Check-ins and check-outs open again in a moment."

**Step 3: post room and tax** (in the job)
- **Which stays:** every stay of the hotel `checked_in` on D whose nights include D (arrival ≤ D < departure), plus any `checked_in` stay with a night before D still uncharged (nights from before brick 13 shipped, or a failed earlier audit). All their uncharged nights dated ≤ D are posted, each with `serviceDate` = the night and the **business date D**, priced and taxed by `priceNights` with the rules in force **on that night** and the stay's inclusive or exclusive basis (decision 0032), room part as accommodation and meals in the rate as food.
- **Where:** the folio the stay's routing names (`roomNightsLetter(routing)`: `room_nights` and `everything` → Folio B, the company folio, made with `ensureCompanyFolio` if the stay is billed to an account and has none yet; otherwise Folio A, made with `ensureFolio` if missing). Exactly as check-out does it.
- **One transaction per stay**, in brick 10's lock order (hotel FOR SHARE, reservation, folios; the corporate account only when creating its folio), re-reading the stay's uncharged nights after the locks. The partial unique index is the guarantee: a night charged meanwhile (by a check-out that got in first) makes that stay's transaction fail on the index, which the job treats as "already charged", re-reads and moves on. Never posted ahead: a night after D is never charged.
- **Resumable:** the job has no cursor; each pass asks "which in-house stays still have an uncharged night ≤ D?" and posts them. Progress (stays done of total, nights, gross) is stored on the run after each stay. A pg-boss retry, a resumed run or a second worker posts only what's missing.
- Per stay, one audit event `folio.room_nights_posted` (below); no per-posting events beyond what `writeCharge` already writes.

**Step 4: reports (the day close)**
- Built inside the roll transaction (step 5) so the figures and the date move together: one **day close** row per hotel per business date, insert-only. Contents in "Behind the scenes › Ledger". The **night audit summary** prints from it (A4, `@react-pdf/renderer`, one page; `printing` skill): hotel, owning company, business date, closed at and by; rooms (available, out of order, occupied, occupancy, ADR, RevPAR); revenue by department before taxes; each tax and the service charge; payments and refunds by method; city ledger invoiced and received; deposits held; no-shows (count, penalties charged and waived, reservation numbers only); shifts closed on D with their differences (shift, drawer, cashier); "Brought forward · movement · carried forward" for guest folios, deposits held and the city ledger, with the line "Balanced". Footer "Printed 26 Nov 2026 07:32 by Tunde Bello". No guest names, contact details or ID data on it.
- Brick 15's reports (manager's flash, revenue by department and payment method, tax report, no-shows, deposits held) read the day close for closed dates; brick 16 is queued from it.

**Step 5: roll the business date** (one transaction, hotel row FOR UPDATE, which waits for in-flight desk transactions)
1. The run is `posting` and the hotel's business date is still D (else: already rolled, the job ends).
2. No `checked_in` stay has an uncharged night ≤ D (else back to step 3; a walk-in or a check-in that slipped in before the run started).
3. **Expire approvals** asked on D at the hotel that are pending or approved-unused (`approval.expired`, reason `business_date_closed`), every kind.
4. **Close folios**: `settled` folios of the hotel with a settled business date ≤ D become `closed` (company folios included).
5. **Back in service**: rooms whose out-of-order period ends on D + 1 (Back in service = D + 1) are set `dirty` through the room status service (`source: 'back_in_service'`), unless already set by the person who ended it.
6. **Scheduled company changes** for the hotel effective D + 1 (owning company, VAT registration; brick 0) are applied, with their existing events.
7. **Day close** written (step 4), with its reconciliation check: for guest folios, deposits held and the city ledger, brought forward (the previous day close's carried forward, or the brick 17 opening balances on the first close) + the day's movement = carried forward computed from the postings, payments, invoices and receipts. A mismatch fails the transaction: nothing rolls, the run is `interrupted` with "The day's figures don't reconcile (₦… on guest folios). Business date not moved. Finance has been told." (email to the hotel's finance members and owners). Postings are append-only and dated, so this only fires on a defect; it's the guard Stage 5's balanced ledger will replace.
8. Business date → D + 1; on the first completed audit, `live_since` = D (go-live).
9. Run → `completed`; audit event `night_audit.completed`.
- After commit: brick 16's owner's daily report job is queued (added by brick 16; nothing is sent in this brick), and every open page at the hotel learns the new date on its next read.

**Interrupted and resume**
- The job retries 3 times with backoff (10 s, 30 s, 90 s). If it still fails, or its worker stops (pg-boss expiry), the run becomes `interrupted` with the step and progress; the page shows "Night audit stopped at 52 of 85 rooms. Nothing was charged twice." → **Resume** (anyone with `night_audit.run` at the hotel, not only the starter). Resume re-queues the same run; it never starts a new one. The desk waits only while the run is posting; once it has stopped the desk carries on, and Resume posts whatever the desk added (a check-out that posted a night first wins on decision 0033's key).
- Unexpected errors go to Sentry with `organizationId`, `propertyId`, run id and step, never guest data.

**Close a cashier shift for someone else** (`cashier_shift.close_other`, new)
- From the Checks row, or the shift sheet on Cash › Shifts, for a shift `open` or `counted` of another person at the hotel. Not one's own (`OWN_SHIFT`: "This is your shift. Close it from My shift.").
- Brick 9's close, unchanged, with a banner "Closing Chiamaka Eze's shift 1 · Desk 1 · counted by you" and one field first: **Why is Chiamaka Eze not closing it?** (required, 5–200 characters; suggestions "Went home without closing", "Off sick"). The closer counts blind (an `open` shift) or picks up a `counted` one at step 2; the difference reason, the limit (the **closer's** `cashier_shift.variance`), the approval kind `cash_variance`, the float kept and the safe drop work as brick 9.
- The shift keeps its own person as the cashier; it stores who closed it, the reason and the device. The original person sees it on My shift history as "Closed by Ibrahim Musa at 00:58".
- Works in a PIN session; needs a connection.

**Pre-go-live business date** (decision 0036, owner decision 4)
- While a hotel has never completed a night audit (`live_since` null), its business date follows its calendar date: a pg-boss job every 15 minutes moves it forward to the calendar date in the hotel's time zone once the local time is **06:00 or later** (so a first audit run at 01:00 still closes the day it belongs to). Only forward, never past the calendar date; audit event `property.business_date_followed` (from, to). Nothing else happens: no postings, no day close, no no-shows.
- The **first night audit is the go-live**: the wizard says "This is Kora Victoria Island's first night audit. Closing 16 Nov makes the hotel live: from then on, setup changes need a reason and reach the owner's report." It closes D like any other night, and `live_since` = D. Opening balances imported by brick 17 are "as of the start of the first business date" and appear as brought forward in that first day close.
- After go-live only night audit moves the date (decision 0006 unchanged).

**Done state and later visits**
- After completion, the page for the new date shows the next night's checks ("Opens from 23:00") with a card **Last night · 25 Nov 2026 · closed 01:01 by Ibrahim Musa** → **Print summary** and **Earlier closes** (a server-paginated list of day closes, newest first, 30 a page: business date, closed at, by, occupancy, revenue, Print).
- Settings › Hotels shows "Current business date: Thu 26 Nov 2026 · Rolled by night audit at 01:01 · Ibrahim Musa" (the hotels spec's line, now real).

### Organization isolation
- `night_audit_runs` and `day_closes` carry `organizationId`; every read and write filters by the organization from the auth context. A run, close or shift id from another group answers "not found". The job loads the run and acts only within its organization and hotel. Idempotency keys are unique per organization.

### Property scoping
- Runs, day closes and checks belong to a hotel (composite keys `propertyId` + id). Every procedure takes the hotel and checks access (`PROPERTY_NOT_FOUND`; archived: read-only). A PIN session acts only on its device's hotel.
- **Night audit is a hotel page:** with **All hotels**, the shared panel "Night audit is per hotel. Pick a hotel." whose rows show each hotel's business date and state ("Business date 25 Nov · Not started", "Closed 26 Nov 00:52 · Bola Ojo", "Running · 40 of 85"). Picking selects it in the top bar. Links carry `?hotel=`.
- **Hotel switch:** going to another hotel closes any sheet over the wizard, focuses the `h1` and announces "Showing Kora Ikeja GRA". A run in progress carries on regardless (it's the server's). A typed count or reason asks first through the leave guard.
- A member limited to some hotels runs the audit only at hotels within access; each hotel closes its own date (Kora Abuja and the others separately).

### Permissions, limits and approvals
| Action | Permission (matrix row) | Limit | Without it |
|---|---|---|---|
| Open the wizard, see checks, preview, progress, earlier closes, print the summary | `night_audit.run` or `leakage.view` (read-only for the second) | – | "Only the night auditor, a GM or finance can open night audit. Ask your GM." |
| Run night audit, resume an interrupted run | `night_audit.run` (existing row: front desk, GM, finance, owner / group admin) | – | Run hidden; read-only page "Only the night auditor, a GM or finance can run night audit." |
| Mark no-show (one or all), Change dates, Cancel | `reservation.manage` (existing; finance doesn't have it) | – | row actions hidden: "Only front desk or a manager can mark no-shows." |
| Waive a penalty | `penalty.waive` or approval `penalty_waiver` (brick 6) | – | brick 6 |
| Check out, extend | `stay.check_out`, `reservation.manage` (bricks 10, 6) | – | as those bricks |
| Close someone else's cashier shift | `cashier_shift.close_other` (**new row**): GM ✓, finance ✓, owner / group admin ✓; not front desk (owner, 30 Nov 2026), who sees "Ask a GM or finance to close it, or Chiamaka to close her own." | difference against the closer's `cashier_shift.variance` | approval kind `cash_variance` (brick 9) |
- "(night)" on the matrix stays a description in Stage 1: any `front_desk` member has `night_audit.run` (as `permissions.ts` already seeds), the run names who ran it, and the owner can remove it from the role in Permissions and limits. A roster-based night shift check comes with HR (Stage 6).
- Running, resuming and closing a shift for someone else work in a PIN session on a registered device of the hotel and need a connection. Nobody approves their own cash difference (brick 9); the closer of someone else's shift is never treated as that shift's cashier for approvals (the approver list excludes the closer and the shift's own person).
- Behind the `front_desk` switch (the page, the job, the new permission).
- **Proposed matrix row** (`docs/DOMAIN.md` and `packages/shared/src/permissions.ts`, Front office group): **"Close another person's cashier shift (`cashier_shift.close_other`)"**: front_desk – (owner, 30 Nov 2026) · cashier – · waiter – · revenue_manager – · fnb_manager – · general_manager ✓ · finance ✓ · owner / group_admin ✓. And the existing row renamed **"Run night audit (`night_audit.run`)"**.

### Audit events
All with `recordAudit` in the action's transaction: actor (the starter for job-written events, with `via: 'night_audit_job'`), device, property, business date, before/after, reason, approver.
- `night_audit.started`: run id, business date, the checks as they stood (counts), the preview (stays, nights, gross), the runner's own shift kept open (shift, drawer).
- `folio.room_nights_posted`: one per stay per run: stay, reservation number, folio letter and whether it's a company folio (account id), nights (dates), gross, net, tax total, routing, `source: 'night_audit'`. No guest contact data.
- `night_audit.interrupted` (step, progress, error code) and `night_audit.resumed` (by whom).
- `folio.closed`, one per settled folio the roll closes (folio letter, stay, `by: night_audit`).
- `night_audit.completed`: business date from D to D + 1, day close id, stays and nights posted, room revenue, folios closed (ids, count), approvals expired (count), rooms back in service, company changes applied, `firstAudit` and `liveSince` when it's the go-live.
- `approval.expired` with `reason: 'business_date_closed'`; `room.status_changed` with `source: 'back_in_service'`; the hotels spec's scheduled-change event; brick 6's `reservation.no_show` and `penalty.recorded` with `source: 'night_audit'` for the bulk action.
- `cashier_shift.count_submitted` and `cashier_shift.closed` (brick 9's) gain `closedFor: { memberId, name }` and `closeOtherReason` when closed for someone else, with `exception: 'shift_closed_for_other'` and `liveProperty`.
- `property.business_date_followed` (pre-go-live, from, to; actor `system`).
- `day_close.printed` (who, device) on each summary print.

### Leakage exceptions
- **Shift closed for someone else** (new, `exception: 'shift_closed_for_other'`, live hotels): every one, on the business date of the close. Owner's daily report line (brick 16): "Shift closed for someone else · Shift 1 · 25 Nov, Desk 1 · Chiamaka Eze's shift, counted by Ibrahim Musa at 00:58 · Reason: went home without closing · Cash ₦2,000.00 short · Reason: change given twice". Any difference is also brick 9's cash variance, with both names.
- **Penalty waived** (brick 6, unchanged) and **void / correction** (brick 10) keep their lines; a waiver approved at night lands on the business date it was given.
- **Not exceptions:** a no-show charged under its terms, a night audit run late, the runner's own shift kept open through the audit, approvals expiring at the close, rooms back in service. Brick 16 states the audit itself as a fact ("Night audit closed 25 Nov at 01:01 · Ibrahim Musa", or "hasn't run").

### Offline behaviour
- Night audit is **online only** (decision 0006). Offline, the page shows the checks and progress as last loaded under the banner "Offline since 01:07 · Showing night audit as of 01:07. Running, resuming and closing shifts need a connection."; Run, Resume, Mark no-show, Close for… and Print are disabled with "Night audit needs a connection." Nothing is queued.
- A run already started carries on on the server; when the device reconnects the page refreshes to the server's state ("Room and tax charges posted · 85 of 85", or "Interrupted at 52 of 85 · Resume").
- Payments queued offline on D sync onto D while it's open; after the date closes they post on D + 1, keep their device time and are flagged for the auditor (brick 10's rule, unchanged).

### Business date
- Every posting the audit makes has business date **D** (the date being closed); room nights carry `serviceDate` = the night. Tax rules are those in force on each night; a rule starting D + 1 never prices D.
- The run, day close and every event carry D; `night_audit.completed` also D + 1.
- After the roll: the Front desk lists, tape chart and Rate calendar move to D + 1; nights ≤ D are read-only; voids of D postings become corrections (finance, brick 10); approvals from D are gone; arrivals for D no longer exist (each was checked in, moved, cancelled or a no-show).
- A cashier shift running through the audit keeps its opening date; its payments before the roll are D, after it D + 1 (brick 9).
- Before go-live: the business date follows the calendar at 06:00 (above).

### Tax lines
- Each night posted stores its tax lines at posting (service charge, VAT when the owning company is VAT registered on that night's business date, Lagos consumption tax), from the rules in force on the night, with the rounding line on inclusive plans, never recomputed (decision 0004). Night audit adds no tax logic: `priceNights` and `nightTaxes`, as check-out.
- Penalties posted by the bulk no-show follow brick 6/10 (taxes backed out as accommodation; tax treatment To verify, unchanged).
- The day close sums tax lines by tax and rate version (base and amount); the summary prints them. The first audit is blocked while any rate in force is **To verify**.

### Foreign currency
- Folios and charges are always naira. The day close reports payments by method with the NGN applied and, for foreign cash, the amounts tendered per currency (from the payments' stored rate, source and date). Nothing is converted at audit.

### Availability locking
- Posting changes no inventory. Mark no-show, Change dates, Cancel and Extend use brick 6's services and their per-date locks unchanged; the bulk no-show calls them one stay at a time.
- **Locks (new):** start takes the hotel row FOR UPDATE briefly (re-check, insert run); each stay's posting transaction takes the hotel row FOR SHARE first, then brick 10's order; the roll takes the hotel row FOR UPDATE, so it waits for in-flight desk transactions and nothing starts on D after it. Unique (`propertyId`, `businessDate`) on runs means one run per date, whoever presses Run.

### Empty, error and edge cases
- **Quiet night** (no checks, no arrivals, nobody in house): preview "Nothing to post: no guests in house tonight." Run still closes the day (empty figures, occupancy 0%) and rolls the date.
- **Loading:** skeleton of the steps, checks list and aside; no layout shift. **Error:** "Night audit didn't load. Nothing changed. Try again." → **Try again**.
- **Before 23:00:** read-only with "Night audit for 25 Nov opens at 23:00."
- **Two people press Run:** one run; the second sees its progress and "Night audit for 25 Nov is already running (Ibrahim Musa, FD-VI-02)."
- **A check-out wins the race for a night:** that stay's night is already charged; the audit skips it (index), the counts stay right.
- **Room moves during the stay:** the night's charge carries the room the stay held on that night (nights before D keep their room, brick 8); a same-day move before audit charges the new room, once.
- **Split folios:** routing `none` → Folio A; `room_nights` or `everything` → Folio B; desk charges are untouched. A stay billed to an account without a Folio B gets its company folio created in the posting transaction.
- **Extension on D after a departure was due:** Extend makes night D a stay night, which step 3 then charges.
- **Departure with a transfer not confirmed:** check-out is blocked (brick 10); the fixes are a manager's confirmation, another payment, or Extend.
- **Arrival on D with no room:** shown "No room"; Check in assigns one (brick 8).
- **OTA modification or cancellation during the run:** channels are Stage 4; then they queue behind `NIGHT_AUDIT_RUNNING` like the desk.
- **Post-audit corrections:** brick 10's correction (finance) on the current date, linked to the original; the closed day's figures and summary never change; the correction is in the next day close and the next owner's report.
- **Business date several days behind:** each date closes in turn; uncharged older nights are posted in the first catch-up run on its business date with their own `serviceDate` and taxes.
- **Hotel's last day close missing for an earlier date before brick 13 shipped:** the first close's brought forward is computed from all postings before D (not from a previous close).
- **Shift's person removed or limited off the hotel:** Close for… still works.
- **Archived master data** (rate plan, room type archived after booking): nights use the stay's stored prices and terms; nothing is re-priced.
- **Idempotency key reused with a different request:** `IDEMPOTENCY_CONFLICT`.
- **Error codes:** `NIGHT_AUDIT_NOT_OPEN` (before 23:00), `NIGHT_AUDIT_BLOCKED` (data: the failing checks), `NIGHT_AUDIT_RUNNING` (another Run while one posts), `NIGHT_AUDIT_STOPPED` (Run while one is stopped: "Night audit stopped. Ask a night auditor, GM or finance to resume it."), `NIGHT_AUDIT_CLOSING` (the desk while a run posts), `NIGHT_AUDIT_CHANGED` (Resume on an older version), `NIGHT_AUDIT_ALREADY_CLOSED`, `NIGHT_AUDIT_NOT_INTERRUPTED`, `DAY_CLOSE_NOT_BALANCED`, `OWN_SHIFT`, `CLOSE_OTHER_REASON_REQUIRED`, brick 9's and brick 6's codes, `PROPERTY_NOT_FOUND`, `PROPERTY_ARCHIVED`, `FEATURE_OFF`.

## Behind the scenes
- **Folio postings:** room-night charges (room part and meals part) through `postRoomNight` only; nothing reversed or moved. Check-out keeps posting any night still uncharged (normally none now): the same function and index, so it's a safety net, not a second poster.
- **Night audit:** this brick.
- **Ledger:** **no chart of accounts or journals in Stage 1** (owner decision 3). The day close freezes, per hotel per business date, what Stage 5 needs to post one balanced journal per company per day, and what bricks 15–16 read:
  - the owning company (entity) and its VAT registration on D;
  - rooms: active rooms, out of order, available room nights, occupied room nights, guests in house, arrivals and departures checked, no-shows and cancellations on D; occupancy, ADR and RevPAR (room-night room part only, before taxes; penalties and meals excluded);
  - revenue before taxes by department and by source (`room_night`, `desk`, `penalty`, `forfeit`), rounding lines, voids and corrections;
  - tax lines by tax and rate version (base, amount);
  - payments and refunds by method (NGN applied; foreign cash tendered by currency), city ledger settlements (count, amount, invoice number range per company);
  - balances, each with brought forward, movement and carried forward: guest folios (open and settled-not-closed), deposits held, city ledger per company (invoices issued, voided, receipts, reversed);
  - counts only, no guest personal data; a `schemaVersion`.
  Why: postings, payments, invoices and receipts are already append-only and dated, so the ledger can be built later for every day since go-live without guessing; what can't be rebuilt later is the state at the close (who was in house, deposits held, the owning company that day), and that's what the day close freezes. A chart of accounts needs each group's accountant to map it; doing it now would delay the pilot for a book nobody reads until Stage 5.
- **Jobs (pg-boss):** `night_audit.run` (data: run id; retry 3, backoff from 10 s, expire 10 minutes; one active job per run via singleton key = run id; on final failure the run is marked `interrupted`), `night_audit.followCalendar` (every 15 minutes, pre-go-live hotels only, idempotent: moves only when the date is behind and it's 06:00 or later locally). `approvals.expire` keeps running every minute; the roll expires what's left for D.
- **Notifications:** in app only: the wizard's progress and toasts; "Business date is now 26 Nov 2026." as a toast on open pages at the hotel when their next read sees the new date. Email to finance members and owners only on `DAY_CLOSE_NOT_BALANCED`. The owner's daily report is brick 16.
- **Data import (brick 17) and go-live:** nothing to import for this brick. Opening balances (city ledger, deposits held) are "as of the start of the first business date" and are the first day close's brought forward. In-house stays imported at go-live carry only nights from the first business date; earlier nights come in as an opening balance on their folio.
- **Code layout:** `apps/api/src/night-audit/` (`checks.ts` pure over its queries, `start.ts`, `post.ts`, `roll.ts`, `day-close.ts` with the figures builder and reconciliation, `follow-calendar.ts`, `read.ts`, `print.tsx`), brick 9's `apps/api/src/cash/shifts/` count and close (taking `closeOtherReason`), `NIGHT_AUDIT_RUNNING` guard in `apps/api/src/reservations/` and `folios/` services via one helper (`requireNotClosing`). Contracts in `@vento/shared` (`night-audit.ts`). Web: `routes/_app/night-audit/`, `components/night-audit/` (`AuditSteps`, `ChecksList`, `PostPreview`, `NoShowList`, `RunProgress`, `AuditDone`, `EarlierCloses`); sidebar **Night audit** in Front office (`/night-audit`, icon moon, feature `front_desk`, needs `night_audit.run` or `leakage.view`); ⌘K "Night audit".

### Data model sketch
All with `id` (UUID v7), `organizationId`, `createdAt`, `updatedAt`. Money `numeric(14,2)` with currency.

| Table | Columns (beyond the above) | Keys and checks |
|---|---|---|
| `night_audit_runs` | `propertyId`, `businessDate`, `status` (`posting`, `interrupted`, `completed`), `step` (`posting`, `closing`), `startedByMemberId`, `startedByName`, `deviceId`, `startedAt`, `staysTotal`, `staysDone`, `nightsPosted`, `grossPosted`, `errorCode`, `completedAt`, `dayCloseId`, `idempotencyKey`, `version` | unique (`propertyId`, `businessDate`); unique (`organizationId`, `idempotencyKey`); status only forward (`interrupted ↔ posting`, then `completed`, trigger) |
| `day_closes` | `propertyId`, `businessDate`, `entityId`, `vatRegistered`, `runId`, `closedAt`, `closedByMemberId`, `closedByName`, `firstClose`, `figures` (jsonb, `schemaVersion`), `currency` (`NGN`) | unique (`propertyId`, `businessDate`); insert-only (`vento_forbid_update_delete()`) |
| `cashier_shifts` (brick 9) | adds `closedByMemberId`, `closedByName`, `closeOtherReason` | `closeOtherReason` not null when `closedByMemberId <> memberId` |
| `properties` | `businessDate`, `liveSince` (existing) | business date only increases (trigger) |

### API procedures (oRPC, contracts in `@vento/shared`)
| Procedure | Input → output | Permission |
|---|---|---|
| `nightAudit.state` | hotel → business date, opens at, checks (rows with counts, names, fix targets), arrivals not checked in, preview (stays, nights, by folio kind, by tax), current run (status, progress) or null, last close (date, at, by), first audit flag | `night_audit.run` or `leakage.view` |
| `nightAudit.markNoShows` | idempotency key, hotel, stay ids with their versions → per stay: marked or the reason not | `reservation.manage` |
| `nightAudit.start` | idempotency key, hotel, business date → run | `night_audit.run` |
| `nightAudit.resume` | run, version → run | `night_audit.run` |
| `nightAudit.closes.list` | hotel, page, pageSize → `{ items, page, pageSize, total }` | `night_audit.run` or `leakage.view` |
| `nightAudit.closes.get` / `.print` | close → figures / PDF (signed URL) | same |
| `nightAudit.groupState` | (All hotels) → per hotel within access: business date, run state, last close | same |
| `cash.submitCount`, `cash.close` (brick 9's) | their inputs plus optional `closeOtherReason` when the shift is another person's → shift | `cashier_shift.close_other` for another person's shift (else brick 9's) |

### Demo seed
Through the services, on their own business dates (D = the seed's business date, 25 Nov 2026 in the walkthroughs). `NIGHT_AUDIT_ANY_TIME=true` is set by the API's dev script (and the Playwright config) so the owner can run it during the day.
- **Last night closed at every hotel:** the seed runs the audit service for D − 1 at each of Kora's four hotels (Kora Victoria Island by Ibrahim Musa at 01:12; the others by their GMs), posting the in-house stays' uncharged nights up to D − 1 on that date (the catch-up rule), so the summaries for D − 1 print real figures and Settings › Hotels shows "Rolled by night audit at 01:12 · Ibrahim Musa".
- **Kora Victoria Island tonight (D):** in-house stays to charge, including Mr Mensah in 502 routed to Folio B · Acme Energy Ltd (₦180,000.00 a night) and the Okoros in 302 (₦102,000.00 a night) on Folio A; **VI-2611-0391** (Standard Queen, 25–27 Nov, ₦147,000.00 transfer deposit, guaranteed) and **VI-2611-0405** (Deluxe King, 25–26 Nov, ₦150,000.00 deposit, note "Guest's Abuja flight cancelled, called 21:30") arriving and not checked in; room **611** due out D with late check-out to 18:00, folio ₦0.00, still checked in; **Chiamaka Eze's shift 1** on Desk 1 open (brick 9's seed); a room back in service on D + 1 (503 if its period allows, else another); one `pending` approval asked on D.
- **Kora Ikeja GRA tonight:** a quiet night (a few in-house stays, no checks) so a 3-click audit can be tried.
- The seed test asserts: one completed run and day close per hotel for D − 1 that reconcile; no `checked_in` stay with an uncharged night ≤ D − 1; Kora VI's checks for D show exactly the four blockers above; `live_since` unchanged (already live).

### Owner's review (what to try)
1. As `ibrahim@kora.example` (or his PIN on FD-VI-02), Kora Victoria Island: **Night audit**. See the rose rows, the preview with the company split, Continue disabled.
2. **Check out or extend** on 611 → check out. **Close for Chiamaka**: give the reason, count ₦49,000.00 → ₦1,000.00 short, reason, close.
3. Step 2: **Mark no-show** on VI-2611-0405 with a waiver asked of Tunde; **Mark 1 as no-show** for the other.
4. **Run night audit for 25 Nov** → confirm. Watch the progress; open Front desk in another tab during it and try a check-in: "Night audit is closing 25 Nov…".
5. Done: the figures, **Print summary**, the top bar's new date. Open 502's reservation: tonight's night on Folio B · Acme Energy Ltd with its tax lines; 302's on Folio A.
6. Press Run again in another tab (or reload): "25 Nov 2026 was closed at …".
7. As `tunde@kora.example` on a phone (375px): approve the waiver from the inbox; open Night audit: last night's card and **Earlier closes**.
8. As `adaeze@kora.example` with **All hotels**: the Pick a hotel panel with each hotel's state; pick Kora Ikeja GRA and run its quiet audit in 3 clicks.
9. Turn the network off mid-run: the banner, disabled buttons, the run completing when you're back.

## Reports
No new catalogue reports. The **night audit summary** is the printed day close (the audit's own record, like a folio print), not a report.
- **Manager's flash**, **Revenue by department & payment method**, **Tax report**, **No-shows & cancellations**, **Deposits held** (brick 15): read the day close for closed dates (frozen), and live data only for the open business date.
- **Owner's daily report** (brick 16): queued at each close; its numbers come from the day close, its exceptions from audit events (adds "shift closed for someone else").
- **Cashier / shift report** (brick 15): shows "Closed by {name}" with the reason for shifts closed for someone else.
- **City ledger ageing**: unchanged (live).

## UI copy
- Sidebar and page: "Night audit" · eyebrow "Kora Victoria Island" · h1 "Night audit · business date 25 Nov 2026" · tab title "Night audit · Kora Victoria Island" · subtitle "Opens from 23:00 · not started" / "Started 01:00 by Ibrahim Musa" / "Closed 01:01 by Ibrahim Musa"
- Steps: "Checks" "No-shows" "Post room & tax" "Reports" "Roll business date" · "Nothing to decide" · a locked step is dimmed with "Fix the checks first", "Decide the arrivals first" or "Runs after posting"
- Checks card: "Checks before posting" · "Fix links open each item in place" · "1 departure not checked out" "611 · Ama Owusu · due out 25 Nov · balance ₦0.00" → "Check out or extend" · "1 cashier shift not closed" "Desk 1 · Chiamaka Eze · open since 06:55" → "Close shift" / "Close for Chiamaka" · "2 arrivals not checked in" "Decided in step 2" · "2 approvals waiting will expire when 25 Nov closes" · "1 Paystack payment waiting · Room 214 · ₦45,000.00. If paid after the audit, it lands on 26 Nov." · "Taxes in force on 25 Nov: service charge 10%, VAT 7.5%, Lagos consumption tax 5%" · "No taxes are set up for Kora Victoria Island. Ask finance to set them up." · "This is the first night audit, and 2 rates are still To verify. Ask finance to verify them." · "Your shift stays open through the audit · Desk 2 · shift 1"
- Preview: "Will post in step 3" · "85 rooms" · "Room revenue (before taxes)" "Meals in the rate" "Service charge 10%" "VAT 7.5%" "Lagos consumption tax 5%" "To folios" "To guest folios" "To company folios" · "Postings are dated business date 25 Nov 2026 even though the calendar shows 26 Nov." · "Nothing to post: no guests in house tonight." · "2 checks block the audit" · "Continue to no-shows" · "Continue to posting" · "Run night audit for 25 Nov"
- No-shows: "2 arrivals for 25 Nov not checked in" · "No room" · "Deposit held ₦147,000.00" · "No-show penalty First night · ₦147,000.00 · paid from the deposit" · "No penalty · not guaranteed" · "Check in" "Change dates" "Mark no-show" "Cancel" · "Mark 2 as no-show" · confirm "Mark 2 arrivals as no-show?" "VI-2611-0391 · Standard Queen · penalty ₦147,000.00, paid from the deposit · VI-2611-0420 · Deluxe King · no penalty. Every night is released. Waivers are asked one at a time." → "Mark 2 no-shows" / "Keep deciding" · "Every arrival for 25 Nov is decided." · "VI-2611-0420 was checked in by Chiamaka Eze at 00:41."
- Run confirm: "Close 25 Nov 2026 at Kora Victoria Island?" "Vento posts 85 room nights (₦15,300,000.00 with taxes) to their folios, files the day's figures and moves the business date to 26 Nov 2026. Charges can't be unposted afterwards; mistakes are corrected on a later date." → "Run audit and close 25 Nov" / "Not yet" · first audit adds "This is Kora Victoria Island's first night audit. Closing 16 Nov makes the hotel live: from then on, setup changes need a reason and reach the owner's report."
- Progress: "Running night audit for 25 Nov 2026…" · "Posting room charges · 40 of 85" · "Filing the day's figures" · "Moving the business date" · interrupted "Night audit stopped at 52 of 85 rooms. Nothing was charged twice." → "Resume" · "Resuming…"
- Done: "Night audit complete for 25 Nov 2026!" · "Business date is now 26 Nov 2026" · "Posted ₦15,300,000.00 room and tax to 85 folios · 1 no-show charged · 1 waived · closed 01:01 by Ibrahim Musa" · "Occupancy" "ADR" "RevPAR" "Revenue" "Payments" · "Print summary" · "Back to front desk" · "Last night · 25 Nov 2026 · closed 01:01 by Ibrahim Musa" · "Earlier closes"
- Earlier closes: columns "Business date" "Closed" "By" "Occupancy" "Revenue" · "Print" · empty "No days closed at Kora Victoria Island yet. The first night audit makes the hotel live."
- Summary (A4): "Night audit summary · Kora Victoria Island · business date 25 Nov 2026" · "Kora Hospitality Ltd · VAT registered" · "Closed 26 Nov 2026 01:01 by Ibrahim Musa" · "Brought forward" "Movement" "Carried forward" "Balanced" · "Printed 26 Nov 2026 07:32 by Tunde Bello"
- Close for someone else: "Close for Chiamaka" · banner "Closing Chiamaka Eze's shift 1 · Desk 1 · counted by you" · "Why is Chiamaka Eze not closing it?" (suggestions "Went home without closing", "Off sick") · "Recorded with your name and Chiamaka's." · toast "Chiamaka Eze's shift 1 closed by you · balanced" · history "Closed by Ibrahim Musa at 00:58 · Went home without closing"
- Toasts: "611 checked out. Room is vacant and dirty." · "1 arrival marked no-show" · "Night audit started" · "Business date is now 26 Nov 2026."
- Errors: "Night audit for 25 Nov opens at 23:00." · "Business date 23 Nov is 3 days behind the calendar. Close 23 Nov first; each day closes in turn." · "Something changed: 1 arrival not checked in (VI-2611-0420, booked at 01:02). Decide it, then run." · "Night audit for 25 Nov is already running (Ibrahim Musa, FD-VI-02)." · "25 Nov 2026 was closed at 01:01 by Ibrahim Musa." · "Night audit is closing 25 Nov. Check-ins and check-outs open again in a moment." · "The day's figures don't reconcile (₦1,250.00 on guest folios). Business date not moved. Finance has been told." · "This is your shift. Close it from My shift." · "Add why Chiamaka Eze isn't closing it." · "Night audit didn't load. Nothing changed. Try again."
- Permission denied: "Only the night auditor, a GM or finance can run night audit." · "Only front desk or a manager can mark no-shows."
- Offline: "Offline since 01:07 · Showing night audit as of 01:07. Running, resuming and closing shifts need a connection." · "Night audit needs a connection."
- All hotels: "Night audit is per hotel. Pick a hotel." · rows "Business date 25 Nov · Not started" / "Running · 40 of 85" / "Closed 26 Nov 00:52 · Bola Ojo"
- Owner's daily report line (brick 16): as under Leakage exceptions.

## Out of scope
- **Automatic runs** at a set time, and a per-hotel night audit time (owner decision 1); the design's "Night audit at" field on Settings › Hotels.
- **Room discrepancy** checks (Stage 2), **open POS bills** and outlet shifts (Stage 3), **channel** modifications during the audit (Stage 4), the design's **unsynced devices** row (needs devices to report their outbox) and **Pause**.
- **Ledger journals, chart of accounts**, GL mapping and bank reconciliation in the books (Stage 5, from the day closes).
- **Comp room nights** (the `room_night.comp` row has no flow yet), **day use**, house use.
- **Correcting the amount of a payment** after its shift closed (payment matching spec question 6): stays as that spec says until a later brick or Stage 5.
- Reopening a closed day, moving a business date back, or catching up many days in one action (a restored hotel closes each day in turn; hotels spec question 4 stays open until a live hotel can be archived).
- Emailing the summary; the owner's daily report itself (brick 16); the flash and other reports' screens (brick 15).
- Practice data clean-up before go-live (going-live journey; brick 17).

## Owner decisions (30 Nov 2026)
All four answered as recommended.

1. **Manual or automatic, and from what time?** **Manual only, opening from 23:00 hotel time on the business date, with no time setting.** Every night has decisions a job can't make (no-shows, waivers, guests who should have left, drawers left open), so an automatic run would stop at the first one; a fixed earliest time stops an accidental afternoon close without one more setting to look after.
2. **Do departures not checked out block the audit, or only warn?** **Block, with Check out or Extend 1 night on the row.** A guest still in the room after their departure date sleeps a night nobody charges, the quietest leak in a hotel; extending is two clicks and charges it tonight.
3. **How much ledger in Stage 1?** **A frozen day close per hotel per business date (revenue by department, tax lines by tax, payments by method, deposits held, city ledger movement, balances brought and carried forward, the owning company), with no chart of accounts or journals until Stage 5, which posts one balanced journal per company per day from them (decision 0036).** The postings are already append-only and dated, so the books can be built for every day since go-live later; the only thing that can't be rebuilt is the state at the close, and a chart of accounts needs each group's accountant before the pilot can start.
4. **What is a hotel's business date before go-live, and what are opening balances "as of"?** **Until the first night audit the business date follows the calendar, moving at 06:00 each morning; the first night audit closes the go-live day and makes the hotel live; opening balances are as of the start of that first business date (the old system's last close) and are the first day close's brought forward.** Setup days need no audits and no amber date, the 06:00 move lets the first audit at 01:00 close the right day, and one as-of date keeps the first day's figures and the old system's last report agreeing.

**Legal checks (not owner decisions):** none new. Night tax lines use brick 3's rules (To verify until finance or legal confirms them under the Nigeria Tax Act 2025 and the Lagos consumption tax law; the first audit won't run while any is To verify). Penalty tax treatment stays brick 6/10's open item. How long day closes and the printed summaries must be kept (accounting records under the 2025 tax acts and CAMA) is to verify; until then nothing is deleted. The day close holds no guest personal data.

## Changes needed in `docs/DOMAIN.md`
1. **Business date** row: "The hotel's accounting day. Moves forward only at night audit, one day per audit, never back; can differ from the calendar date after midnight. Before go-live it follows the hotel's calendar date, moving at 06:00 local time (decision 0036)."
2. **Night audit** row: "End-of-day close for a hotel's business date, run by a person from 23:00 that day (never automatically). Checks (departures not checked out, cashier shifts not closed except the runner's own, taxes in force; on the first audit, no rate To verify) → no-shows (every arrival not checked in is checked in, moved, cancelled or marked no-show) → post every in-house night not yet charged with its tax lines to the routed folio → freeze the day close → roll the date (expire the date's approvals, close settled folios, set rooms back in service dirty, apply scheduled company changes). One run per date; resumable; idempotent (decision 0033's key). Room discrepancies join in Stage 2, open POS bills in Stage 3; the ledger posts from the day closes in Stage 5."
3. New terms (Folios, payments and the night audit): **Night audit run** ("One hotel's audit of one business date: `posting → completed`, or `interrupted` until resumed. While posting, check-ins, check-outs, no-shows, moves and new arrivals for that date wait; payments and charges don't."); **Day close** ("The frozen figures of a closed business date per hotel: rooms and occupancy, revenue by department, tax lines by tax, payments by method, city ledger and deposits held, balances brought forward and carried forward, the owning company. Insert-only; later corrections land on later dates. Read by reports and, from Stage 5, the ledger."); **Night audit summary** ("The one-page A4 print of a day close."); **Close for someone else** ("A cashier shift closed and counted by another person with `cashier_shift.close_other` and a reason; the shift stays the cashier's; an exception.").
4. **Folio** row: "`→ closed` (when night audit closes the business date it was settled on)". **Posting** row: "room nights … post once per night (night audit each night from brick 13; check-out posts any night still uncharged)". **Due at check-out** row: "Balance plus room nights not yet posted (normally none once night audit runs)."
5. **Go-live** row: "… set by the first completed night audit (brick 13), which closes the go-live day. Opening balances are as of the start of the first business date."
6. **Permissions matrix:** rename "Run night audit" to "Run night audit (`night_audit.run`)"; add row "Close another person's cashier shift (`cashier_shift.close_other`)": front_desk – (owner, 30 Nov 2026) · general_manager ✓ · finance ✓ · owner / group_admin ✓. Paragraph: "Night audit is opened with `night_audit.run` or `leakage.view` (read-only); running and resuming need `night_audit.run`, work in a PIN session and need a connection. In Stage 1 every front desk member has it; '(night)' describes who uses it, and a roster check comes with HR. Marking no-shows from the audit needs `reservation.manage`. Closing someone else's shift needs a reason, uses the closer's variance limit and is always an exception; nobody closes their own shift that way."
7. **Exception** list: add **shift closed for someone else** ("`cashier_shift.closed` with `exception: 'shift_closed_for_other'` and `liveProperty: true`: every one, with the shift, drawer, cashier, who closed it, the reason, and any difference.").
8. **Approval** row: "Expires … and when night audit closes the business date it was asked on (`reason: 'business_date_closed'`)."

## Changes needed in walkthroughs (product-manager, same change as the build)
- `night-audit.md`:
  - **Who:** "any `front_desk` member has the run-night-audit permission in Stage 1; a roster check comes with HR". Open question on "night shift" answered so.
  - **Step 2:** the Stage 1 checks are departures not checked out, shifts not closed (his own stays open), taxes, with arrivals decided in step 2 and amber notes for approvals and Paystack requests; the Pool bar bill and room discrepancy are marked "from Stage 3" and "from Stage 2". Opening the wizard writes nothing; `night_audit.started` is written at Run.
  - **Steps 3–4:** in step 2 of the wizard; step 3 adds "or **Mark 1 as no-show** for the rest".
  - **Step 7:** if Chiamaka's Desk 1 shift is still open, Ibrahim uses **Close for Chiamaka** with a reason (an exception for the owner); closing another person's shift is no longer deferred.
  - **Step 9:** one **Run night audit for 25 Nov** plus a confirm runs posting, the day close and the roll; remove "Day use in 304" (not in Stage 1). Check-ins and check-outs wait about a minute while it posts.
  - **Steps 12–13:** "Reports" = the day close and **Print summary**; the report viewer and the other reports are brick 15; the ledger line becomes "Day's figures filed · balanced" (brought forward + movement = carried forward), with the ledger posting itself in Stage 5.
  - **Step 14:** no separate click; the roll is the run's last step; also closes settled folios, expires approvals, sets 503 back in service dirty when its period ends.
  - "What can go wrong": "Ledger doesn't balance" becomes "Day's figures don't reconcile"; add "Before 23:00: 'Night audit for 25 Nov opens at 23:00.'" and "Departure still in the room: Extend 1 night".
  - "Becomes tests" as in Tests below; Open questions: carry-over of POS bills stays for Stage 3; automatic start answered (manual only).
- `going-live.md` step 13 and open questions: the business date follows the calendar until go-live (moving at 06:00); 16 Nov is Vento's first business date because the date followed the calendar to it; the first audit closes it and makes the hotel live; opening balances are as of the start of 16 Nov and are its day close's brought forward; ledger opening balances stay Stage 5.
- `front-desk-morning.md`: the folio header's "Plus n room nights to post at check-out" appears only when a night is still uncharged; check-out normally posts none.
- `docs/journeys/README.md` demo world: "Night audit (brick 13): last night (D − 1) closed at every hotel (Kora Victoria Island by Ibrahim Musa at 01:12); tonight at Kora Victoria Island: VI-2611-0391 and VI-2611-0405 not checked in, 611 due out and still in house, Chiamaka's Desk 1 shift open; Kora Ikeja GRA a quiet night."

## Changes needed in `docs/design/screen-inventory.md`, `docs/design/CHANGES.md`, the `design-system` skill and `docs/ARCHITECTURE.md` (with the build)
- **Inventory:** "Night audit wizard" → built (Stage 1 brick 13: checks, no-shows, posting preview, run with progress and resume, done, earlier closes, summary print, phone). Properties row: drop "Night audit time still to build (brick 13)" (no setting: opens from 23:00).
- **CHANGES:** sidebar entry under Front office, not Finance (Finance is Stage 5); "Pause" removed (the run is short and resumable); arrivals not checked in move to step 2 and don't block step 1; "1 cashier shift not balanced · no reason yet" becomes "not closed" with Close for…; "open restaurant check", "room discrepancy" and "device has unsynced actions" rows wait for Stages 3, 2 and a later brick; "Rates loaded for all 99 in-house rooms" and "POS, minibar and laundry postings balanced" become "Taxes in force on 25 Nov" and "Your shift stays open"; the aside adds meals and the guest/company split and its button follows the step; the done screen's "Owner's daily report sent" card waits for brick 16; "4 reports filed" becomes "Print summary"; the design's people (Bola Ojo, Tunde Alabi, Folake Nwosu, Ifeoma Uche) are placeholders (the seed uses Ibrahim, Tunde Bello, Adaeze Okafor, Kunle Ade). **New patterns (ui-designer to check):** the no-shows step, the run confirm and progress, the interrupted state, Earlier closes, the summary print, the phone layout (steps as a top progress bar, checks as cards, sticky primary), loading, error and offline states.
- **design-system skill:** "Night audit" under Hotel patterns: the five steps, rose blocks, amber notes, emerald done; one Run with a confirm; progress from the server.
- **ARCHITECTURE:** `night-audit/` and the job; the lock order (hotel FOR SHARE per stay, FOR UPDATE at start and roll); `requireNotClosing` in desk services; `day_closes` insert-only.

## Tests (tester, with the build)
**API** (against the test database)
- Checks: each rule (departures ≤ D, shifts except the runner's own, taxes and the first-audit To verify rule, arrivals ≤ D); notes don't block; Run re-checks on the server and refuses when something changed.
- Time rule: refused before 23:00 on D (fake clock, Lagos), allowed after, and at once when the date is behind; `NIGHT_AUDIT_ANY_TIME` refused in production.
- Posting: one charge per stay night across audit + check-out race (200 runs), job killed mid-step and resumed, posting pass run twice, two workers: exactly N charges; routing `none` → A, `room_nights`/`everything` → B (company folio created when missing); meals part as food; tax lines from the rules in force on each night (a rate starting D + 1 not used); catch-up of older uncharged nights on D with their own `serviceDate` and rules; nights after D never charged.
- Roll: refused while a stay has an uncharged night ≤ D; approvals of D expired with the reason; settled folios closed; out-of-order rooms back in service set dirty; scheduled company change applied; day close written once (trigger refuses update/delete); reconciliation failure leaves the date and marks the run interrupted; date moves exactly one day; second start for D refused; `live_since` set on the first run only.
- Desk during a run: check-in, walk-in, check-out, no-show, moves and new arrivals for D refused with `NIGHT_AUDIT_CLOSING` while it posts, and accepted once it has stopped; payments and charges accepted on D; after the roll, an offline payment synced posts on D + 1 flagged.
- Bulk no-show: brick 6's penalty and release per stay, partial failure reported per row, `source: 'night_audit'`.
- Close for someone else: reason required; own shift refused; closer's limit used; approver list excludes closer and cashier; exception event with both names.
- Pre-go-live follow: moves forward at 06:00 local, never past the calendar, only for hotels not live, never back.
- Day close figures: revenue by department, tax lines, payments by method, city ledger and deposits held movements against hand-built fixtures; no guest personal data in `figures`.
- Permissions per row (waiter, housekeeping, cashier refused; finance runs but can't mark no-shows; `leakage.view` read-only), PIN session limited to its hotel, organization isolation, property scoping, feature switch; audit events in the same transactions.

**Web** (Vitest): the checks list states and which step's primary shows; the preview sums; the progress and interrupted states from polled run data.

**E2E** (`apps/web/e2e/night-audit.spec.ts`, desktop and phone; three nights on Mr Mensah's stay in `apps/web/e2e/journeys/golden-thread.spec.ts`): Run disabled while a check blocks, each fix link opens the right record; check out 611, close Chiamaka's shift for her, waive one and bulk-mark one no-show, run, see progress and done, business date moves; a second run says already closed; offline during the run disables the buttons and the page catches up; All hotels shows Pick a hotel with states. `accessibility.spec.ts` gains the checks step (blocked and clear), no-shows step, run confirm, progress, interrupted, done, earlier closes, Pick a hotel, light and dark, desktop and phone.
