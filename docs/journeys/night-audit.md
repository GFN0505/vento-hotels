# Night audit

## Who, goal, device, stage
- **Who:** Ibrahim Musa, night auditor at Kora Victoria Island (a `front_desk` member; any `front_desk` member has the run-night-audit permission in Stage 1, and a roster check comes with HR). Tunde Bello approves a waiver from his phone. Kunle Ade (finance) corrects a mistake the next morning.
- **Goal:** close business date 25 Nov 2026 cleanly: every arrival, departure, bill and shift accounted for, room and tax charges posted, the day's figures filed and balanced, business date moved to 26 Nov.
- **Device:** front desk PC 2 at Kora Victoria Island. Tunde on his own phone (password + 2FA). Night housekeeping on a housekeeping phone.
- **Stage:** 1 (front office, brick 13). The 22:00 room check is stage 2, the open bill and outlet shift at the Pool bar are stage 3, ledger posting from the day closes is stage 5 (decision 0036).
- **Screens:** 15 night audit wizard, 30 arrivals/departures/in-house, 5 reservation detail, 31 cancel/no-show dialog, 39 room checks and discrepancy alert, 34 cash (shift close), 11 POS (open bill), 35 report viewer, 20 owner's daily report, 29 approvals inbox, 36 sync queue, 28 audit log, 7 folio (correction).

Calendar date is **Thu 26 Nov 2026**, 00:30. Business date is still **Wed 25 Nov 2026**; the top bar shows both ("Business date 25 Nov · Today 26 Nov"). Amounts marked * include tax lines from the seed's tax configuration.

## The walkthrough

1. **23:00 Start of shift.**
   - *Does:* signs in on PC 2 and opens his cashier shift on Desk 2: the hand-over reads "From Ibrahim Musa · shift 3 of 24 Nov · ₦20,000.00 · matches".
   - *Sees:* in-house 86, arrivals still due 2, departures not checked out 1 (the Front desk lists' In house, Arrivals and Departures, counted from checked-in stays since brick 8).
   - *Behind the scenes:* audit events `member.signed_in`, `cashier_shift.opened`.

2. **00:30 Open the night audit wizard.**
   - *Does:* **Night audit** in the sidebar (Front office) or ⌘K → "Night audit".
   - *Sees:* #15 "Night audit · business date 25 Nov 2026", steps Checks · No-shows · Post room & tax · Reports · Roll business date. **Checks before posting**, each with a count and a fix link: rose "1 departure not checked out · 611" → **Check out or extend**; rose "1 cashier shift not closed · Desk 1 · Chiamaka Eze · open since 06:55" → **Close for Chiamaka**; amber "2 arrivals not checked in · decided in step 2"; amber "2 approvals waiting will expire when 25 Nov closes"; emerald "Taxes in force on 25 Nov" and "Your shift stays open through the audit · Desk 2 · shift 1". The aside previews what step 3 will post (85 rooms, room revenue before taxes, each tax, to guest and company folios). **Continue to no-shows** is disabled: "2 checks block the audit". From stage 3 an open POS bill (Pool bar, Femi) and an outlet shift join the checks; from stage 2, room discrepancies from the 22:00 room check. Calabash is already clear: Femi and Halima settled table 15 at 23:10 (see `waiter-dinner-service.md`).
   - *Behind the scenes:* the checks are queries for business date 25 Nov, re-read every 10 seconds; the arrivals are the front desk's "to come" (confirmed, due on or before the business date: fix brief D6), so the two always agree; opening the wizard writes nothing. It opens from 23:00 on the business date.

3. **Arrival not checked in: mark no-show with the policy charge (wizard step 2, No-shows).**
   - *Does:* after the fixes in steps 5 and 7, **Continue to no-shows** lists both arrivals with their deposit and penalty. VI-2611-0391, Standard Queen, 25–27 Nov, guaranteed by a ₦147,000.00* transfer deposit (first night with tax lines). No call, no message. He clicks **Mark no-show** on its row, or **Mark 1 as no-show** for the rest once VI-2611-0405 is decided.
   - *Sees:* the dialog (#31, the cancel dialog's no-show variant, opened from the row; **Mark 1 as no-show** asks one confirm instead, "Mark 1 arrival as no-show? VI-2611-0391 · Standard Queen · penalty ₦147,000.00, paid from the deposit. Every night is released."): "Policy: Best available: a no-show is charged the first night. Penalty First night · ₦147,000.00*. 2 nights released (25 and 26 Nov)." He clicks Mark no-show · ₦147,000.00 penalty.
   - *Behind the scenes:* one transaction: status `no_show`, penalty recorded to charge on business date 25 Nov, Standard Queen released for 25 and 26 Nov (locked rows). From brick 10 the penalty is posted with tax lines in the no-show transaction and paid from the deposit held; any credit left is on Deposits held for a refund or forfeit. Audit events `reservation.no_show`, `penalty.recorded`.

4. **Arrival not checked in: waive with permission (wizard step 2).**
   - *Does:* **Mark no-show** on VI-2611-0405's row, Deluxe King, 25–26 Nov, deposit ₦150,000.00*. The reservation note from 21:30 says the guest's Abuja flight was cancelled. Ibrahim can't waive penalties, so he ticks Waive the penalty, reason "Flight cancelled, guest called 21:30", Ask to waive, picks Tunde and taps "Mark no-show now and send the waiver to Tunde's inbox".
   - *Sees:* "Marked no-show · waiver sent to Tunde"; the Penalty card reads "Waiver asked of Tunde Bello · expires 01:08". At 00:41 Tunde approves from the approvals inbox (#29) on his phone with his PIN; the card turns to "Waived · Approved by Tunde Bello".
   - *Behind the scenes:* the no-show and release happen at once; the waiver is applied when Tunde approves, in his transaction (decision 0028). Audit event `reservation.penalty_waived` with requester Ibrahim, approver Tunde and `exception: 'penalty_waived'`. When both are decided the step reads "Every arrival for 25 Nov is decided."

5. **Departure not checked out.**
   - *Does:* room 611 was due out 25 Nov with a late check-out to 18:00. The key is in the drop box and the folio balance is ₦0.00 (prepaid). Clicks **Check out or extend** on the row; brick 10's check-out sheet opens over the wizard; **Check out**. (Had the guest stayed, **Extend** adds one night, which tonight's audit charges.)
   - *Sees:* "611 checked out. Room is vacant and dirty."
   - *Behind the scenes:* `stay.checked_out` at 00:44 against business date 25 Nov; no room charge for 25 Nov is posted to that stay. The row turns emerald.

6. **Open POS bill at the Pool bar (from stage 3).**
   - *Does:* sees "Pool bar · Table 2 · ₦31,200.00 · open since 23:15 · Femi". The check row reads "1 POS bill still open" (rose, blocks Run), with "Ask the server or the F&B manager to close it." Femi is covering the bar's last orders. Ibrahim has no POS permissions, so he calls him. Femi asks the guest to sign and posts the bill to room 401 (in house, name checked).
   - *Sees:* the check refreshes to green on its own within seconds.
   - *Behind the scenes:* check status `posted_to_room`; charge lands on the room 401 guest folio with tax lines on business date 25 Nov. Audit event `pos_check.posted_to_room` (Femi, bar tablet, Pool bar).

7. **Shift not closed: Chiamaka went home.**
   - *Does:* Chiamaka Eze's shift 1 on Desk 1 has been open since 06:55; she left at 15:10 without closing it. Front desk can't close a colleague's shift (GM and finance only, owner 30 Nov 2026), so Ibrahim's row reads "Ask a GM or finance to close it, or Chiamaka to close her own." He calls Tunde, who opens Night audit at Kora Victoria Island and clicks **Close for Chiamaka**. Brick 9's close opens with the banner "Closing Chiamaka Eze's shift 1 · Desk 1 · counted by you" and first asks **Why is Chiamaka Eze not closing it?**: "Went home without closing". Tunde counts Desk 1 blind, submits, sees the expected figures, gives a reason for any difference (over his own ₦5,000.00 limit Tunde approves from his inbox), keeps the float and bags the rest.
   - *Sees:* "Chiamaka Eze's shift 1 closed by you · balanced". The row turns emerald. Chiamaka will see "Closed by Ibrahim Musa at 00:58 · Went home without closing" on her My shift history. Ibrahim's own Desk 2 shift stays open through the audit.
   - *Behind the scenes:* `cashier_shift.count_submitted` and `cashier_shift.closed` with `closedFor` (Chiamaka), the reason and `exception: 'shift_closed_for_other'`: every shift closed for someone else is an exception for the owner's daily report, with both names. The shift stays Chiamaka's; the difference is measured against Ibrahim's limit, and neither of them can approve it. *From stage 3:* the Pool bar's outlet shift (Femi, bar tablet) joins this check; Halima's Calabash shift, closed at 22:45 with "₦1,000.00 short · Reason: change given twice on table 2", counts as closed.

8. **Room discrepancy from the 22:00 check (from stage 2).**
   - *Does:* the checks show rose "1 room discrepancy not resolved · Room 402 · shown occupied, found empty at 22:00 (attendant: Peter Eko)" holding Run, with **Resolve** to Leakage (Stage 2 brick 8). Ibrahim can't resolve it (the GM or owner does, ⚑ 10), so he calls Tunde, who calls the room at 00:55; the guest answers. Tunde resolves it on Leakage with the reason "Guest out at check time, confirmed in room 00:55".
   - *Sees:* the check gone from the list; Run is no longer held by it.
   - *Behind the scenes:* audit event `room_discrepancy.resolved` (kind `sleeper`, reason, resolver Tunde). It is listed as resolved in the owner's report of the business date it was found.

9. **01:00 Run night audit: post room and tax charges, file the day, roll the date.**
   - *Does:* all checks green and every arrival decided. Step 3 repeats the preview with the company split; he clicks **Run night audit for 25 Nov**, reads "Close 25 Nov 2026 at Kora Victoria Island? Vento posts 85 room nights (₦15,300,000.00* with taxes) to their folios, files the day's figures and moves the business date to 26 Nov 2026. Charges can't be unposted afterwards; mistakes are corrected on a later date." and clicks **Run audit and close 25 Nov**. One run does posting, the day close and the roll.
   - *Sees:* progress "Running night audit for 25 Nov 2026… Posting room charges · 40 of 85"; steps 3, 4 and 5 tick in turn. 85 occupied rooms, 1 out of order (503, AC fault), 119 available. Mr Mensah in 502: ₦180,000.00 (all-in) to the Acme folio (Folio B · Acme Energy Ltd, by the stay's routing Room nights) with the VAT, Lagos consumption tax and service charge inside it as lines. The Okoros in 302: ₦102,000.00 with the same tax lines on their own folio.
   - *Behind the scenes:* `night_audit.started` (Ibrahim, PC 2, 25 Nov, the checks and preview), then one pg-boss job for the run, on the server. Each room charge carries a unique key (one unreversed charge per stay night, decision 0033), so a retry never posts twice; check-out posts only a night still uncharged, through the same function. Each night goes to the folio the stay's routing names (brick 12: `room_nights` or `everything` send room nights and their meal allocation to Folio B, the company folio for a stay billed to a corporate account). Settled folios, company folios included, close with the date. Tax lines stored with rate, base and amount from the configuration in force on 25 Nov. While it posts, check-ins, check-outs and arrivals for 25 Nov wait about a minute ("Night audit is closing 25 Nov. Check-ins and check-outs open again in a moment."); payments and charges carry on.

10. **01:00 The internet goes down just after he confirms.**
    - *Does:* nothing he can do on the server side. The offline banner appears.
    - *Sees:* "Offline since 01:00 · Showing night audit as of 01:00. Running, resuming and closing shifts need a connection." with "Posting room charges · 52 of 85". Run, Resume, Mark no-show, Close for… and Print are disabled with "Night audit needs a connection." He can still read the in-house list (marked "as of 01:07"), change room status, and take cash on his shift; those show "Saved on this device".
    - *Behind the scenes:* the audit runs on the server, so posting continues while the hotel is offline. Nothing on PC 2 can start, skip or repeat a step offline. Nothing is queued.

11. **01:06 Back online.**
    - *Does:* the banner clears; the wizard refreshes to the server's state.
    - *Sees:* "Night audit complete for 25 Nov 2026!" · **Business date is now 26 Nov 2026** · "Posted ₦15,300,000.00* room and tax to 85 folios · 1 no-show charged · 1 waived · closed 01:01 by Ibrahim Musa" (₦13,515,000.00 room revenue before taxes). If the server job had stopped, the page shows "Night audit stopped at 52 of 85 rooms. Nothing was charged twice." → **Resume** (anyone who can run the audit), and resuming posts only the 33 missing charges.
    - *Behind the scenes:* a cash payment queued on PC 2 at 01:03 syncs with its idempotency key after 25 Nov closed, so it posts on 26 Nov with its device time kept and is flagged for the auditor.

12. **Reports: the day close.**
    - *Does:* on the done screen, **Print summary**.
    - *Sees:* the figures card (Occupancy 71%, 85 of 119 available · Average room price (ADR) · Room revenue per room (RevPAR) · Revenue · Payments by method) and the one-page A4 **night audit summary**: rooms, revenue by department before taxes, each tax and the service charge, payments and refunds by method, city ledger and deposits held, no-shows (VI-2611-0391 charged, VI-2611-0405 waived), shifts closed on 25 Nov with their differences, and "Brought forward · movement · carried forward" with "Balanced". No guest names on it. **Reports › Manager's flash** (#35, brick 15) opens on 25 Nov the next morning from this day close (occupancy, ADR, RevPAR, revenue by department, taxes, payments, with the month to date), as do **Revenue by department and payment method** and **Tax summary**; a date still open says "Its flash is ready after night audit."
    - *Behind the scenes:* the **day close** for 25 Nov is written once, insert-only, in the same transaction that moves the date, so reprints and later reports always match.

13. **Day's figures filed · balanced.**
    - *Sees:* "Balanced" on the summary: for guest folios, deposits held and the city ledger, brought forward + the day's movement = carried forward.
    - *Behind the scenes:* the reconciliation runs inside the roll; a mismatch fails it and the date doesn't move. Right after the roll commits, the `ledger.post-day` job posts the day to Kora Hospitality Ltd's ledger (Stage 5 brick 2, decision 0040): one balanced journal for Kora Victoria Island dated 25 Nov, "Created by night audit", with revenue by charge code and department, VAT, Lagos consumption tax and service charge payable, payments by method, deposits, and guest and city ledger. A charge code with no account goes to Suspense instead of stopping the audit.

14. **01:01 The business date rolls (no separate click).**
    - *Sees:* "Business date is now 26 Nov 2026." The top bar updates on every device at Kora Victoria Island within a minute, or as they reconnect.
    - *Behind the scenes:* the roll is the run's last step, in one transaction under the hotel row lock: approvals asked on 25 Nov still waiting expire, settled folios close, 503 comes back in service as dirty when its out-of-order period ends, every room occupied tonight turns dirty for housekeeping (one `room.status_changed` per room, source `stayover`, Stage 2), any scheduled company change applies, the day close is written, and the business date moves forward exactly one day. Running the audit again for 25 Nov returns "25 Nov 2026 was closed at 01:01 by Ibrahim Musa." Audit event `night_audit.completed`. The owner's daily report is queued from the close from brick 16 (Kora Abuja and the other hotels close their own dates separately).

15. **09:15 next morning: a mistake found after audit.**
    - *Does:* Chiamaka notices the Okoro folio has the same ₦18,000.00 laundry charge twice on 25 Nov. She can't void it: 25 Nov is closed and she only voids her own postings on the same business date. She requests a correction with reason "Duplicate laundry posting".
    - *Sees:* finance gets the request; the finance member posts a correction on business date 26 Nov linked to the original line, with the original tax lines reversed at the rates stored on that line.
    - *Behind the scenes:* the original posting stays; a negative posting points to it. The ledger gets a reversing entry dated 26 Nov. The 25 Nov reports are not changed; the correction appears in the 26 Nov owner's report as an exception.

## What can go wrong
- **Audit started twice** (two PCs, double click): one run; the second sees its progress and "Night audit for 25 Nov is already running (Ibrahim Musa, FD-VI-02)."
- **Before 23:00:** the checks and preview are read-only with "Night audit for 25 Nov opens at 23:00." If nobody ran last night, it opens at once: "Business date 23 Nov is 3 days behind the calendar. Close 23 Nov first; each day closes in turn."
- **Departure still in the room:** **Extend** adds 1 night on the row, which tonight's audit charges. It is never refused for cover (brick 13b): the night is already being slept, so a night not paid for is saved and the owner's report shows "Not covered · … extended 1 night at night audit · ₦147,000.00 · Ibrahim Musa".
- **Something changed after the checks** (a walk-in at 01:02): Run is refused, nothing is saved, and the wizard says what to decide.
- **Check can't be fixed** (bar still trading at 01:00): the wizard keeps Run disabled and says which item blocks it (open POS bills from stage 3; see Open questions).
- **Waiver not approved:** the no-show stands with the penalty to charge; Ibrahim or the day team can ask again from the Penalty card; once posted (brick 10), waiving it writes the reversal on the folio.
- **Day's figures don't reconcile:** "The day's figures don't reconcile (₦… on guest folios). Business date not moved. Finance has been told." The run is interrupted; front desk keeps working on 25 Nov. The GM and owners also get "Night audit for 25 Nov stopped" in the bell under Needs action, as they do when a run fails after its retries (Stage 2 brick 6); a finished run puts "Night audit finished" in their bell.
- **Power cut on the PC:** the server keeps going; Ibrahim reopens on any registered PC and the wizard shows where it is.
- **Shift's person off sick or removed:** **Close for {name}** still works, with a reason.
- **Offline postings for a closed date:** if a device syncs after 25 Nov is closed, its postings go to 26 Nov with the original time kept and are flagged for the auditor in #36.
- **Tax rule changes at midnight:** charges for 25 Nov use the rule in force on 25 Nov, never the one effective 26 Nov.

## Targets
- Pre-checks to rolled date: under 15 minutes on a normal night, excluding phone calls.
- Each fix link reaches the record in 1 click; each fix in ≤ 3 clicks.
- Posting 120 rooms with tax lines: under 30 seconds on the server.
- Resume after a connection drop: no manual cleanup, no duplicate postings.

## Becomes tests
No journey spec of its own: each item names the feature specs that prove it (API tests under `apps/api/src/`, browser specs under `apps/web/e2e/`). Three nights at Kora Victoria Island also run end to end on Mr Mensah's stay in `apps/web/e2e/journeys/golden-thread.spec.ts` (hop 8).
- Run stays disabled while a check blocks; each fix link opens the right record; check out 611, **Close for Chiamaka** with a reason, waive one and bulk-mark one no-show, run, see progress and done, business date moves to 26 Nov (`apps/api/src/night-audit/night-audit.test.ts`, `apps/web/e2e/night-audit.spec.ts`).
- No-show posts the policy penalty with tax lines on business date 25 Nov, applies the deposit and releases future inventory; the bulk action marks each stay in its own transaction and reports any that changed (`apps/api/src/reservations/change/change.test.ts`, `apps/web/e2e/night-audit.spec.ts`, `apps/web/e2e/modify-cancel.spec.ts`).
- Waiver is refused for front desk alone; with GM approval no penalty posts and the audit event has requester and approver (`apps/api/src/reservations/change/change.test.ts`, `apps/web/e2e/modify-cancel.spec.ts`).
- Closing someone else's shift needs `cashier_shift.close_other` and a reason, uses the closer's limit, never your own shift, and is an exception with both names (`apps/api/src/night-audit/night-audit.test.ts`, `apps/web/e2e/night-audit.spec.ts`).
- Room charges post once per stay night: posting twice, killing the job mid-step and resuming, two workers, or a check-out racing the audit yields exactly 85 charges (`apps/api/src/night-audit/night-audit.test.ts`, `apps/api/src/night-audit/runs.test.ts`).
- Refused before 23:00 (unless `NIGHT_AUDIT_ANY_TIME`, refused in production); check-ins and check-outs for 25 Nov refused with `NIGHT_AUDIT_RUNNING` while it posts, payments accepted (`apps/api/src/night-audit/night-audit.test.ts`, `apps/api/src/night-audit/runs.test.ts`).
- Offline during the audit: wizard actions are disabled, server state completes, the device catches up on reconnect (`apps/web/e2e/night-audit.spec.ts` "keeps running on the server when the device goes offline mid-run"; resume after a stopped job in `apps/api/src/night-audit/runs.test.ts`).
- The day close for 25 Nov is written once, reconciles (brought forward + movement = carried forward) and holds no guest personal data; a mismatch leaves the date unmoved (`apps/api/src/night-audit/night-audit.test.ts`, `apps/api/src/night-audit/runs.test.ts`). The ledger journal for 25 Nov balances for Kora Hospitality Ltd, once per hotel and date (`apps/api/src/ledger/post-day.test.ts`, golden thread hop 8).
- Business date becomes 26 Nov; a second audit for 25 Nov is refused; approvals of 25 Nov expire; settled folios close (`apps/api/src/night-audit/night-audit.test.ts`, `apps/web/e2e/night-audit.spec.ts`).
- After audit, front desk can't void a 25 Nov posting; finance can post a linked correction dated 26 Nov, with the tax lines reversed at the rates stored on the posting, and the 25 Nov day close is unchanged; front desk needs finance's approval (`apps/api/src/folios/correction.test.ts`).
- **All hotels** shows Pick a hotel with each hotel's state (`apps/web/e2e/night-audit.spec.ts`).
- Step 8 (Stage 2): an unresolved room discrepancy holds Run with **Resolve** to Leakage, resolved only by the GM or owner with a reason, never the checker (`apps/api/src/room-checks/room-checks.test.ts` "holds night audit…", `apps/web/e2e/room-checks.spec.ts`; golden thread hop 8 resolves the seed's before each run).
- Stage 3: an open POS bill blocks the audit (tested with that stage).

## Open questions
- **Night auditor role:** settled in `docs/DOMAIN.md`: any `front_desk` member has the run-night-audit permission in Stage 1; "(night)" describes who uses it, and a roster check comes with HR (Stage 6). The owner can remove it from the role in Permissions and limits.
- **Remote approval:** DOMAIN says the approver signs in or enters their PIN on the same device; screen 29 allows approving from a phone. Is remote approval allowed for waivers at night? *Answer:* yes: the inbox is the same mechanism for any kind (Stage 1 brick 5); waivers use it from brick 6.
- Should an open POS bill be allowed to **carry over** to the next business date when an outlet trades past audit, or must every bill close first? Stays open for stage 3.
- Can someone close **another person's cashier shift** (e.g. a cashier who went home)? *Answer (brick 13):* yes, with `cashier_shift.close_other` (GM, finance and the owner; not front desk, owner 30 Nov 2026) and a reason; the closer counts blind under their own limit, the shift stays the cashier's, and every one is an exception in the owner's report.
- Is a **waived no-show penalty** an exception in the owner's daily report? *Answer:* yes, "penalty waived" (Stage 1 brick 6), with requester, approver, amount and reason.
- What time is the owner's daily report sent: as soon as audit finishes, or at a fixed morning time? With four properties, one message or one per property?
- Room discrepancy checks, POS and the ledger are stages 2, 3 and 5, but night audit is stage 1. Which checks and steps does the stage 1 audit include? *Answer (brick 13):* departures not checked out, cashier shifts not closed, taxes, and arrivals decided in step 2; posting, the day close and the roll. Room discrepancies join in stage 2, open POS bills in stage 3, ledger posting from the day closes in stage 5.
- The demo world has no named **finance** member for the correction. Add one to the seed? *Answer:* Kunle Ade (finance, group) is in the seed.
- Is "post room and tax charges" allowed to start automatically at a set time if no one runs the audit? *Answer (owner, 30 Nov 2026):* no, manual only, opening from 23:00 hotel time with no time setting (decision 0036). If nobody runs it the date stays and the owner's report says so.
