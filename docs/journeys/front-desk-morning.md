# Front desk morning

## Who, goal, device, stage
- **Who:** Chiamaka Eze, front desk agent (`front_desk`), Kora Victoria Island, morning shift 07:00–15:00. Tunde Bello (GM) approves one discount on the same PC with his PIN.
- **Goal:** get every arrival into a ready room, settle every departure, and hand over a drawer that balances.
- **Device:** front desk PC 1 (registered to Kora Victoria Island), A4 printer, a Moniepoint POS terminal on the counter, desk camera for ID scans.
- **Stage:** 1 (front office). The AC fault, work order and OOO come from stage 2; settling to the city ledger is Stage 1 brick 12 (allocation, credit notes and e-invoicing are Stage 5).
- **Screens:** 22 sign-in and manager PIN approval, 35 report viewer (guest register), 34 cash and deposits (open shift, blind count, matching queue), 30 arrivals/departures/in-house, 7 folio and check-out, 6 check-in and 60-second walk-in, 21 registration card, 31 front desk dialogs (room move, take payment), 13 work orders, 29 approvals inbox, 28 audit drawer.

**Setting:** Wednesday 25 Nov 2026. Calendar date and business date are both 25 Nov 2026 (Ibrahim closed 24 Nov at 01:05). This is the same day as `room-attendant-shift.md` and `waiter-dinner-service.md`. Amounts marked * include tax lines; like the dinner walkthrough they use service charge 10% and, for illustration only, VAT 7.5% and Lagos consumption tax 5%. Tests read rates from configuration.

## The walkthrough

1. **06:52 Sign in.**
   - *Does:* taps her avatar on the lock screen of front desk PC 1 and enters her 4-digit PIN.
   - *Sees:* the Front desk lists (#30) with the Tonight strip. Top bar: "Kora Victoria Island · Business date 25 Nov 2026". No property switcher: she is limited to Kora Victoria Island.
   - *Behind the scenes:* PIN checked against the device's cached salted hash, so sign-in works offline. Audit event `member.signed_in_with_pin` (Chiamaka, PC 1, Kora Victoria Island, business date 25 Nov).

2. **06:55 Open her cashier shift.**
   - *Does:* opens **Cash**, Desk 1 is picked; counts the float by note (₦1,000 × 30, ₦500 × 30, ₦200 × 20, ₦100 × 10) and presses Open shift.
   - *Sees:* the hand-over "From Tunde Bello · shift 2 of 24 Nov · ₦50,000.00 · You counted ₦50,000.00 · matches"; then "Cashier shift 1 · 25 Nov 2026 · Open · Float ₦50,000.00".
   - *Behind the scenes:* Desk 1 locked, one shift per drawer and per person checked; `cashier_shift` with float by note, hand-over, device and business date; audit event `cashier_shift.opened`. Brick 10 adds: before this, Take payment and Check out said "Open a shift to take payments". (⌘K "Open shift" returns with the command palette brick.)

3. **07:05 Read the day.**
   - *Sees first, on Home:* "Today at Kora Victoria Island · Business date 25 Nov 2026 · as of 07:05": **Arrivals** 38 (12 checked in · 26 to come), **Departures** 31 (19 checked out · 12 due), **In house** 89 rooms, **Rooms left tonight** 16 of 117 rooms to sell, and **Your shift** Open · Shift 1 · Desk 1. Each figure opens its list: Departures opens the Front desk on its Departures tab.
   - *Then sees, on the Front desk:* the tabs Arrivals, Departures and In house with their counts, and "Tonight · 25 Nov — occupied · arriving · vacant · 1 out of order · not in a room yet" (the tape chart's figures). Each arrival shows room readiness (emerald Inspected or Clean, amber Dirty, "Due out · Asante K.", "Not in a room") and the booking's notes. Mr Daniel Mensah · Acme Energy · 502 · amber "Dirty" · "Early arrival 11:30, quiet room".
   - *Behind the scenes:* stays with arrival = business date; readiness is the room's housekeeping status, and "Due out" when its in-house guest leaves today. (Balance due comes with brick 10.)

3a. **07:10 Assign today's arrivals.**
   - *Does:* opens the Tape chart, opens Deluxe King's Unassigned lane and drags Mrs Adebayo onto 408.
   - *Sees:* rows free for both nights light up; "Funmilayo Adebayo assigned to 408 · Undo".
   - *Behind the scenes:* the stay and room 408 are locked, 408 is checked free for 25 and 26 Nov, no inventory row changes; `stay.room_assigned`. About 5 seconds.

4. **07:35 Departure of an Acme Energy guest (Mr Kayode Ajibola).**
   - *Does:* Departures: "Kayode Ajibola · 4xx · Due out · ₦4,500.00 + ₦390,000.00 to Acme" → **Check out** (O). Stay 22–25 Nov · 3 nights, Deluxe King on Acme Energy B&B, routing Room nights to Acme Energy Ltd (from the booking).
   - *Sees:* his 3 nights (22, 23, 24 Nov · ₦390,000.00) are already on Folio B · Acme Energy Ltd, each posted by night audit on its business date, so the sheet has no Room nights to post (it appears only when a night is still uncharged). Step **Settle**: Folio A (his Minibar) ₦4,500.00; **Folio B · Acme Energy Ltd** ₦390,000.00 with **Settle to Acme Energy Ltd** already chosen and the credit line "Owes ₦4,420,000.00 · in house ₦0.00 · this stay ₦390,000.00 · ₦10,190,000.00 left of ₦15,000,000.00", and an optional **LPO number**.
   - *Behind the scenes:* `checkOut.prepare` gives the preview: Acme's exposure is what it owes Kora Hospitality Ltd (two opening balances and KHL-000118, less the ₦2,000,000.00 received on 23 Nov), plus in-house charges on its other open company folios at every hotel (none yet: Mr Mensah hasn't arrived), plus this bill. Postings grouped by business date, each with its tax lines inside the all-in price; balances derived, never stored.
   - *Note:* the walkthroughs' earlier Acme departure from 502 at 07:40, which Blessing turns for Mr Mensah ([room attendant's shift](room-attendant-shift.md)), isn't seeded: in the demo 502 is simply dirty.

5. **Split settlement.**
   - *Does:* Folio A: **Take payment** inline, "POS terminal", ₦4,500.00, the RRN from the slip. Folio B: leaves **Settle to Acme Energy Ltd**, types LPO "ACM-PO-77120", then **Check out Room 4xx** (↵). Three clicks; two for a guest whose Folio A is already ₦0.00.
   - *Sees:* "Kayode Ajibola checked out of 4xx · Invoice KHL-000119 to Acme Energy Ltd"; the last step offers **Print invoice** and **Print folio**. Folio B shows "Payment · City ledger · Acme Energy Ltd · Invoice KHL-000119". The A4 invoice: all-in lines with **Includes** service charge, VAT and consumption tax, Total due ₦390,000.00 with the amount in words, due 25 Dec 2026 · 30 days, Acme's TIN and billing address, the LPO, and "Pay by transfer · Zenith Bank … · Use reference KHL-000119". His room turns `vacant` + `dirty`.
   - *Behind the scenes:* in brick 10's check-out transaction: the folios, then Acme's account row and Kora Hospitality Ltd's invoice counter are locked; any night still uncharged would post here (none: night audit posted them); exposure is recomputed under the lock and checked against the limit; a `city_ledger` payment for the folio's balance (no shift, reference = the invoice number); invoice **KHL-000119** issued with its frozen snapshot and content hash, dated 25 Nov, due 25 Dec; folios settled, stay checked out. If anything fails nothing is saved and no number is used. Audit events `payment.taken`, `folio.settled_to_city_ledger`, `invoice.issued`, `stay.checked_out`; printing writes `invoice.printed` (a second print says "REPRINT · copy 2"). Within the limit this isn't an exception. Emailing the invoice to Acme and the receipt to WhatsApp wait for providers; today it's printed or downloaded.

6. **10:15–10:25 AC fault in 503, room move.** (Stage 1; Stage 2 adds Blessing's fault report and the work order.)
   - *Does:* Tunde hears from maintenance that 503's AC compressor needs a part. On the Tape chart he clicks 503 → Put out of order, 25–27 Nov, reason AC.
   - *Sees:* "Room 503 has Emeka Kalu on 25–27 Nov. Move the booking first." Mr Kalu is in house 23–27 Nov in 503: Chiamaka moves him to 501 from the In house tab (Room move, reason Maintenance, 4 clicks). Nights 23–24 Nov stay in 503 on the tape chart; 503 turns dirty. Then Tunde puts 503 out of order: "503 out of order until 27 Nov", and Executive King's Available row drops by one on 25 and 26 Nov.
   - *Behind the scenes:* the move locks Mr Kalu's reservation and rooms 501 and 503, keeps 23–24 Nov as a room segment in 503 (decision 0030) and sets 503 dirty in the same transaction; the out-of-order locks 503 and Executive King's rows for 25 and 26 Nov, checks no night goes short, and removes one room; audit events `stay.room_moved` (503 → 501, in house), `room.status_changed` (`source: 'room_move'`) and `room.out_of_order` (`exception: 'out_of_order'`). Tomorrow's owner's report lists it.

6a. **10:32 Phone booking.**
   - *Does:* Ms Sarah Collins calls for 9–12 Dec. Chiamaka opens New reservation, picks the dates and 1 adult, sees Deluxe King "7 · 5 · 3" and Junior Suite "Sold out 11 Dec", picks Bed & breakfast, finds no match for Collins, adds her (British, phone), and books.
   - *Sees:* ₦504,000.00* for 3 nights, deposit due ₦168,000.00* by 27 Nov, ≈ £258.46 at ₦1,950/£; reservation VI-2611-0483; she copies the confirmation into WhatsApp with Zenith Bank 0123454471 and the reference.
   - *Behind the scenes:* one transaction locks Deluxe King for 9, 10 and 11 Dec, checks the overbooking limit (0), adds one booked room per night, stores the plan price and terms; audit events `guest.created`, `reservation.created`. About 75 seconds.

6b. **10:36 Discount over her limit.**
   - *Does:* Mr Kola Bankole, a repeat guest, calls for the same Deluxe King, Bed & breakfast, 9–12 Dec, and asks for 15%. Chiamaka sets 15% with reason Repeat guest; on Review the button reads Ask for approval · 15%. Tunde comes to the desk, taps his name and enters his PIN, then Approve 15% and book.
   - *Sees:* "15% is over your 12% discount limit. A manager with a higher limit can approve it when you book."; the prompt with ₦168,000.00 → ₦142,800.00 a night and ₦504,000.00 → ₦428,400.00* incl. taxes; VI-2611-0484 with "Approved by Tunde Bello".
   - *Behind the scenes:* the server checks Tunde's PIN on the shared counter, that he works at Kora Victoria Island, isn't Chiamaka, and that 15% is within his 50%; the approval is bound to the priced stay and used once inside the booking transaction. Audit events `approval.granted` (method PIN on FD-VI-01) and `stay.discount_applied` with approver Tunde. About 15 seconds more than a normal booking.

6c. **11:10 Guest adds a night.**
   - *Does:* Ms Collins calls to stay until 13 Dec. Chiamaka opens VI-2611-0483, Modify (or M), sets Leave to 13 Dec, saves.
   - *Sees:* "+1 night", "Sat 12 Dec · Bed & breakfast · new night at today's rate ₦168,000.00", ₦504,000.00 → ₦672,000.00*, "Deluxe King is free on 12 Dec. Same plan, no approval needed.", Save · +₦168,000.00. Activity: "Changed · 9–12 Dec → 9–13 Dec 2026 · ₦504,000.00 → ₦672,000.00".
   - *Behind the scenes:* one transaction locks the reservation and Deluxe King for 12 Dec, adds one booked room, keeps 9–11 Dec at their stored prices and prices 12 Dec at today's Bed & breakfast rate; audit event `reservation.modified`. About 25 seconds.

6e. **11:12 Mr Mensah extends.**
   - *Does:* drags the end of his bar on 502 to 30 Nov.
   - *Sees:* "+₦360,000.00" (2 nights on Acme Energy, all-in), "Room 502 is free both nights", "+₦360,000.00 · Covered by Acme Energy Ltd" (brick 13b), Extend stay.
   - *Behind the scenes:* brick 6's modify with room 502 locked, then (brick 13b) his folios FOR SHARE and Acme's account row: the two new nights are within Acme's credit left, so nothing more is asked; `reservation.modified`. A guest on Pay later dragging one more night sees "₦… not covered yet" and **Open Modify**, where Save asks for Pay later again.

6d. **11:20 Late cancellation.**
   - *Does:* Mr Obi cancels VI-2611-0447 (Executive King, 26–28 Nov); free cancellation ended 24 Nov, 14:00. Chiamaka clicks Cancel, picks Guest request and cancels.
   - *Sees:* "Penalty: First night · ₦257,250.00*", "2 nights released (26 and 27 Nov)", Cancel booking · ₦257,250.00 penalty; then Cancelled with the Penalty card "To charge".
   - *Behind the scenes:* both nights released under the inventory lock; `reservation.cancelled` and `penalty.recorded`; the penalty is charged from the deposit once folios arrive (brick 10). If Tunde agrees to waive it, she ticks Waive the penalty with a reason, he enters his PIN on her screen (Approve waiver and cancel), and the owner sees "Penalty waived … Approved by Tunde Bello" tomorrow.

6f. **10:38 Mrs Okafor's part payment (brick 13b).**
   - *Does:* **Check in** on Mrs Ngozi Okafor (Deluxe King B&B, 25–27 Nov, ₦336,000.00*): her October NIN and ID photo are reused, so the sheet opens on Room 404. The primary reads **Take ₦186,000.00**; she clicks it, picks POS terminal, types the RRN from the slip and **Take ₦186,000.00 by POS**, then **Check in to 404**. Four clicks.
   - *Sees:* the aside's amber "₦186,000.00 not covered yet", under it "Stay ₦336,000.00 incl. taxes · Deposit ₦150,000.00 · transfer · matched"; after the payment it turns emerald **Stay covered**. Had Mrs Okafor said she pays at check-out, **Ask for Pay later** → Pays at check-out → Tunde taps his name and PIN → "Pay later approved by Tunde Bello · ₦186,000.00" → Check in to 404 (six clicks); with Tunde away, **Send to Tunde** and "Waiting for Tunde…" until he approves from his phone.
   - *Behind the scenes:* the payment is brick 10's on Folio A, saved on its own; the check-in works the cover out again inside its transaction (her folios FOR SHARE) and stores it on the stay and in `stay.checked_in` (`cover`). On Pay later: `approval.granted` (kind `pay_later`, bound to her stay and version and the reason), used inside the check-in, and `stay.pay_later_used` (`exception: 'pay_later'`) for tomorrow's owner's report.

7. **10:40 Walk-in: the Okoro family.**
   - *Does:* **W** on the Front desk. Mr and Mrs Okoro with two children, 25–27 Nov · 2 nights. Picks Standard Queen (sofa bed) → room 302 (inspected) → Best available → Mr Okoro (Nigerian, NIN, home address typed, ID photo taken with the desk camera) → **Check in to 302**.
   - *Sees:* one screen (#6 walk-in). Standard Queen ₦120,000.00 × 2 nights with tax lines listed separately; the total updates as she types; Mr Okoro's NIN masked once saved.
   - *Behind the scenes:* reservation (source `walk_in`), stay, registration and check-in in one transaction; Standard Queen locked for 25 and 26 Nov; `reservation.created`, `guest.registration_captured`, `guest.id_document_captured`, `stay.checked_in`. The folio comes with brick 10.

8. **Discount above her limit.**
   - *Does:* Mr Okoro asks for a better price. She sets 15%, reason "Family, 2 nights midweek, low Standard Queen occupancy".
   - *Sees:* the same approval prompt as step 6b. In the same dialog: "15% is above your 10% limit. Ask a manager to approve." Tunde taps his avatar and enters his PIN. Rate becomes ₦102,000.00 per night, ₦204,000.00 before tax lines.
   - *Behind the scenes:* the server re-checks both limits (front desk ≤ 10%, GM ≤ 50%) and that Tunde isn't approving his own action. Audit event `stay.discount_applied`: before ₦120,000.00, after ₦102,000.00, reason, actor Chiamaka, approver Tunde. It is an exception in tomorrow's owner's daily report.

9. **Transfer payment and deposit.**
   - *Does:* Mr Okoro transfers the stay ₦249,900.00* plus a ₦50,000.00 deposit for extras, ₦299,900.00* in one transfer. She picks "Bank transfer", enters his bank and the session reference `100004251125104131234567`, then issues keys for 302.
   - *Sees:* stay balance ₦0.00, ₦50,000.00 in credit, and "Transfer ₦299,900.00 · Not confirmed".
   - *Behind the scenes:* `bank_transfer` payment with reference, unmatched until it appears in the payment matching queue (#34). Walk-in time on the clock: 58 seconds from W to the toast (recorded as `durationSeconds` on `stay.checked_in`), plus the wait for Tunde.
   - *Stage 1 (brick 10):* she picks Bank transfer on the walk-in's Payment card, ₦299,900.00*, the session reference; the walk-in checks in with the payment on her shift in the same transaction; ₦50,000.00 sits as credit for extras. `payment.taken` (Not confirmed until Tunde confirms it or brick 11 matches it); no key is recorded (after v1). *Behind the scenes (brick 11):* Kunle's next statement import matches it by its reference and confirms it; until then Tunde can confirm it by hand. **Brick 13b:** a transfer typed at the desk no longer covers the stay ("A transfer typed here isn't confirmed. Use Paystack, or ask for Pay later."): she uses Paystack (below), cash or POS, or asks Tunde for Pay later (**Check in to 302 · Pay later approved**), which is in the owner's report.
   - *Stage 1 (brick 11b):* she picks Bank transfer, sees "Paystack fee ₦2,000.00 · paid by the guest · Guest transfers ₦301,900.00", presses **Check in and show account**; Mr Okoro transfers to the one-time account; seconds later "Confirmed by Paystack". No reference typed, no wait for Tunde. *Behind the scenes:* `payment_request.created`, `payment.taken` (`confirmedBy: 'paystack'`) after Verify; the transfer is never in the matching queue. "Guest already transferred to Zenith ••••4471? Record it with the reference" keeps brick 10's form.

10a. **11:10 502 is clean.**
   - *Does:* Blessing calls; Chiamaka clicks 502 → Mark clean.
   - *Sees:* "502 marked clean · Undo".
   - *Behind the scenes:* `room.status_changed` dirty → clean with her name; works offline. (Stage 2 replaces the call with the attendant app and Grace's inspection.)

10. **11:35 Check in Mr Mensah.**
    - *Does:* 502 turned emerald (clean) at 11:10. She clicks "Check in" on his row, checks his Ghanaian passport and photographs it with the desk camera.
    - *Sees:* the check-in sheet (#6): Verify ID (the photo's preview), Registration with the **foreign national section** (passport `G••••••12` once saved, Not required · ECOWAS citizen preset, occupation, arriving from Accra, next destination Accra), then Room 502 Clean · Chiamaka Eze · 11:10 and **Check in to 502**; the card prints. The aside's emerald "Stay covered · Covered by Acme Energy Ltd · room nights" (brick 13b): nothing more to ask.
    - *Behind the scenes:* passport number encrypted at rest (decision 0031); the passport photo in the private bucket behind 60-second links for GMs and owners. One guest profile for the group. Audit events `guest.id_document_captured`, `guest.registration_captured`, `stay.checked_in`, `registration_card.printed`.

11. **Folios and key.**
    - *Does:* confirms the routing that came with the corporate booking, takes ₦30,000.00 cash as a deposit for extras, has him sign the registration card (#21, printed at check-in) and hands key 502. (Stage 1: the card and signature are built; folios and the deposit come with brick 10, and no key is recorded until key cards after v1.)
    - *Sees:* Folio A, Mr Daniel Mensah: extras (breakfast, Calabash, Pool bar, room service, laundry, minibar), ₦30,000.00 in credit. **Folio B · Acme Energy Ltd** (once its first room night posts): room on Acme Energy, ₦180,000.00 per night, room only, incl. taxes and service charge; the header reads "Folio B pays: Room nights" and "Acme Energy Ltd · CL-0001 · Credit used ₦4,810,000.00 of ₦15,000,000.00" after Mr Ajibola's settlement.
    - *Behind the scenes:* the stay's routing **Room nights to Acme Energy Ltd** came from Acme's Pays for when the reservation was booked with the account (brick 12); nothing to set at check-in. Folio B is created on first use and linked to the account. Cash deposit posted to Folio A on business date 25 Nov, on her shift. No room charge yet: night audit posts it. Audit event `payment.taken` (`folio.routing_set` only if someone changes the routing, with a reason while in house).

11b. **Check out Mr Asante (brick 10).**
    - *Sees (after 12:00, the hotel's check-out time):* Departures reads "Departures · 2 due · 2 past check-out" and the Tonight strip "2 past check-out"; Mr Asante's and Mr Ajibola's rows say amber **Past 12:00** with **Extend**, **Charge late check-out** and **Check out**. Before 12:00 they read "Leaves today" as before.
    - *Does:* Departures: "Kwame Asante · 405 · Balance ₦14,500.00" → **Check out** (O). His 3 nights (22, 23, 24 Nov · ₦450,000.00) are already on Folio A from night audit, so the sheet goes straight to Settle: his ₦450,000.00 transfer of 24 Nov is amber, "Not confirmed in the bank yet". She clicks **Ask to confirm**; Tunde checks the Zenith app and confirms from his inbox with his PIN. She takes ₦14,500.00 by POS (RRN from the slip) inline, then **Check out Room 405**.
    - *Sees:* "Kwame Asante checked out of 405"; 405 turns dirty ("Set by check-out · Chiamaka Eze"); he moves to **Checked out today**; Print folio (A4 Guest folio) is offered.
    - *Behind the scenes:* in one transaction: any room night still uncharged posted once (none here; decision 0033), every folio ₦0.00, no transfer unconfirmed, stay `checked_out`, folios `settled`, room dirty. `payment.taken`, `payment.transfer_confirmed`, `stay.checked_out`, `room.status_changed` (`source: 'check_out'`).
    - *Stage 1 (brick 11b):* the ₦14,500.00 is paid by **Card** (Show QR: "Paystack fee ₦322.34 · paid by the guest · Guest pays ₦14,822.34"; he pays on his phone and the sheet reads "₦14,500.00 received · Confirmed by Paystack") or by the POS terminal as before; his ₦450,000.00 transfer of 24 Nov (recorded the old way) still needs Tunde or the statement. Check-out waits while a Paystack payment is still waiting.

11c. **A wedding books ten rooms (brick 14).**
    - *Does:* Mrs Folake Ibekwe calls about her daughter's wedding. Chiamaka opens the **Ibekwe–Okoli wedding** (already booked by Sade: 6 Deluxe King and 4 Executive King, D+10 → D+12, Bed & breakfast, room nights on one master folio). The organiser's list arrives on WhatsApp; **Add names** (click 1), she pastes the last three lines ("Halima Garba, 0803 555 0201, Deluxe King" …), checks the table ("“Executive” → Executive King") and presses **Add 3 names** (clicks 2–3).
    - *Sees:* "3 names added"; **Named 10 of 10**; the rooming list shows every guest. **Open master folio** shows "Master folio · Ibekwe–Okoli wedding" at ₦0.00; she takes the organiser's deposit there with **Take payment**, as on any folio.
    - *Behind the scenes:* one reservation with ten stays; each name finds or adds a guest (`stay.guest_named`). On arrival day each guest checks in from Arrivals; their room is covered by what the master folio holds, first come first served (decision 0037's rule; owner, 1 Dec 2026). Night audit posts every room night to Folio M (decision 0038); guests' own folios have only their extras.

11d. **13:20 The police ask for the guest register (brick 15).**
    - *Does:* two officers from the Bar Beach division ask for the foreign guests staying last night. **Reports › Guest register** (click 1–2), **Foreign nationals only** (click 3), **Print or PDF** (click 4); she types "Police request, Bar Beach division" and presses **Print register** (click 5).
    - *Sees:* the register for the night of 24 Nov: room, guest, nationality, passport (masked: "Passport A0•••••67"), visa or permit ("ECOWAS · not required" for a Ghanaian guest), arrived from, next destination ("Missing" in rose for one guest), stay; the A4 print; "Register exported · recorded".
    - *Behind the scenes:* `reports.exportRegister` records `guest_register.exported` (Chiamaka, PC 1, the night, foreign only, print, 4 rows, the reason) before the print opens. ID numbers never leave Vento unmasked (open question 1 in `stage-1-reports.md`).

12. **14:45 Close her shift with a blind count.**
    - *Does:* Cash → Count and close; counts the drawer by note and enters each POS terminal's merchant slips and her confirmed transfers, without seeing what is expected; Submit count, confirm.
    - *Sees:* only then "Expected ₦80,000.00 · Counted ₦80,000.00 · Balanced" and takings by method; Close shift with ₦50,000.00 float kept and ₦30,000.00 to the safe in bag S-2211. (Figures beyond the float arrive with brick 10's payments; in Stage 1 brick 9 the expected is ₦50,000.00. **Reports › Cashier shifts** lists her shift with its takings by method once counted.)
    - *Stage 1 (brick 11b):* Paystack payments aren't counted; they're listed after the count as "Paystack · not counted".
    - *Behind the scenes:* expected snapshotted at submit, count locked; `cashier_shift.count_submitted`, `cashier_shift.closed` with counted, expected and difference. A difference would need a reason (and Tunde's PIN above ₦5,000.00) and would appear in the owner's daily report.

## What can go wrong
- **No shift open:** Take payment and Check out say "Open a shift to take payments", with the button beside it.
- **Early arrival, room not ready:** check-in lists ready rooms of the type first; a room not ready can be chosen with a warning ("403 is dirty. The guest can register now and get the key when it's clean."), and the stay shows **Waiting for room** until the room is marked clean.
- **Check-in made on the wrong booking:** Undo within 8 seconds; after that Tunde reverses it with a reason (never his own); the room is set dirty and it's in tomorrow's owner's report.
- **No camera at the desk:** a GM or the owner can skip the ID photo with a reason; the stay shows **ID photo to add** until one is added.
- **Walk-in for a sold-out type:** the type shows "0 left" and can't be picked. If two agents take the last Standard Queen at the same moment, the second sees "Standard Queen was just sold for 25 Nov. Pick another type." Nothing is saved for the second.
- **Booking for a sold-out night:** the type shows 0 and "Sold out 11 Dec"; if two agents book the last room at once, the second sees "Deluxe King was just sold for 11 Dec" with what is still free, and nothing is saved.
- **Approver not at the desk:** she sends it to Tunde's inbox; Review shows "Waiting for Tunde Bello · expires 11:06"; he approves from his phone with his PIN and she books. If he doesn't answer in 30 minutes it expires and she asks again or lowers it. The room isn't held while she waits.
- **Internet down:** walk-ins are disabled with "Walk-ins need a connection to check live availability"; check-in of an arrival already in a room works (the typed numbers and the ID photo are kept encrypted on the PC) and shows "Will sync" until it goes through. Cash and POS-terminal payments come with brick 10. A check-in Vento refuses when it syncs ("Daniel Mensah's check-in to 502 couldn't sync: 502 went out of order at 11:40.") stays above the lists and in the **Sync queue** (top bar chip) with **Open check-in**, which opens that arrival's check-in sheet again, and **Discard…** ("Discard Daniel Mensah's check-in to 502? … Check Daniel Mensah in again from Arrivals."). Its typed ID details were already deleted from the PC when Vento answered.
- **Transfer not yet in the bank:** Not confirmed until the statement import matches it, or Tunde confirms it; it doesn't cover a check-in (owner, 30 Nov 2026, decision 0037, superseding 28 Nov): the check-in sheet lists it with **Ask to confirm**, and turns covered without reopening once Tunde confirms. The guest can't check out on it either.
- **Stay not covered:** "₦186,000.00 not covered yet. Take a payment, or ask a GM or finance for Pay later." Nothing is saved. A Pay later approved for ₦186,000.00 is used for less if a part payment came in since; if more is now owed (a charge posted), "₦210,000.00 is now not covered, more than the ₦186,000.00 approved. Ask again." Chiamaka can't approve her own, and Sade (revenue) isn't asked: only a GM or finance.
- **Company short of credit:** "Acme Energy Ltd has ₦120,000.00 credit left"; the rest is the guest's to cover.
- **Offline and not covered:** "You're offline. Take cash or POS to cover ₦186,000.00. Pay later needs a connection." Cash or POS taken first counts; if the cover changed meanwhile (a deposit voided), the check-in is still accepted when it syncs and the owner's report shows **Not covered**.
- **Transfer recorded for the wrong amount:** never matched; Chiamaka voids and re-records it while her shift is open (after that it ages and is in the owner's report).
- **Same RRN typed twice:** "Reference 412038877195 was already recorded on VI-2611-0455 (₦183,750.00, 24 Nov). Check the receipt." Nothing is saved.
- **A charge on the wrong room:** Undo within 8 seconds; after that Void with a reason (her own postings; anyone else's needs Tunde). A payment is voided only while her shift is open; after the count it's a refund.
- **Refund above her limit:** "₦25,000.00 is over your ₦20,000.00 refund limit. A manager can approve it here." Tunde types his PIN or approves from his inbox.
- **Guest wants a night that's sold out:** "Sold out 12 Dec" on the Room type and Save; nothing changes.
- **Waiver without a manager nearby:** she cancels now and sends the waiver to Tunde's inbox; the Penalty card shows "Waiver asked of Tunde Bello" until he answers, then "Waived · Approved by Tunde Bello".
- **Wrong approver PIN:** "That PIN didn't match. 2 tries left." The tries count with the lock screen's; five lock his PIN for 15 minutes.
- **Over the credit limit:** the Settle step turns rose, "Over Acme Energy Ltd's ₦4,500,000.00 limit by ₦310,000.00 · owes ₦4,420,000.00 · this stay ₦390,000.00", and asks for a reason (Company confirmed payment, Long-standing account, Other) and **Ask for approval**: Tunde (or finance) enters his PIN on her screen (**Approve and check out**) or approves from his inbox. A GM checking out himself sees **Settle over the limit** with the reason only. Either way it's a "Credit limit exceeded" line in tomorrow's owner's report.
- **Acme went over its limit while the sheet was open** (another hotel settled an Acme folio): the server's check decides: "Acme Energy Ltd went over its limit since you opened this. Add a reason and ask for approval."
- **Company without credit, or archived:** the row says why ("Acme Energy Ltd has no credit. Take payment.") and she takes the payment on Folio B instead.
- **Wrong check-out to Acme:** Tunde reverses it the same business date: the invoice is voided and keeps its number ("Invoice KHL-000119 to Acme Energy Ltd will be voided. It keeps its number."); the next one is KHL-000120. After that date it waits for credit notes (Stage 5).
- **Trying to void the city ledger payment:** "This went to Acme Energy Ltd's city ledger. Reverse the check-out the same day, or ask finance."
- **OOO would overbook:** "Executive King would be 1 room short on 26 Nov." before anything changes; nothing is saved.
- **Room move to a dirty room:** dirty rooms are listed after ready ones with their status; moving to one is allowed.
- **Guest asks for a better room type while the booked type has rooms:** Room move lists only the booked type; dropping on another type says "A Deluxe King room is free: assign one of those". An upgrade is offered only when the booked type is full; otherwise it's a Modify (a booking change, re-priced).
- **Blind count mismatch:** variance shown only after submission; a reason is required to close; the count can't be edited afterwards, and the count can't be reopened.
- **Hand-over doesn't match:** "From Tunde Bello · ₦50,000.00 · You counted ₦48,000.00 · ₦2,000.00 short"; a reason is required to open, Tunde's PIN above ₦5,000.00.
- **Paystack doesn't answer** (brick 11b): after 8 seconds "Paystack isn't answering. Take the transfer with its reference; your GM or the bank statement confirms it." → Record with reference (brick 10's form, amount kept). Offline, Bank transfer opens the reference form with "Paystack needs a connection."
- **The guest never pays:** at expiry "No transfer received by 14:32…"; nothing posted; a walk-in's unpaid request is the walk-in-not-paid exception.
- **Wrong amount:** Paystack returns it to the guest, or Vento records what arrived with "Different amount" ("Paystack received ₦300,000.00, not ₦301,900.00. Balance ₦1,900.00").
- **Drawer busy:** "Desk 1 · Ibrahim Musa's shift" can't be picked; she takes Desk 2.

## Targets
- PIN sign-in to arrivals list: under 5 seconds.
- Check-in of a pre-assigned returning guest whose stay is covered: 2 clicks; part paid, 4 clicks (Take, take, Check in); Pay later with the GM at the desk, 6. Check-in of a first-time foreign national with the passport photo: under 2 minutes trained, under 5 minutes for a new agent with no training.
- Walk-in: under 60 s from W to the toast, excluding payment (brick 10) and the approver's wait.
- Assign a room: 1 drag. Room move: 3 clicks. Extend by drag: 2 actions. Mark clean: 2 clicks.
- Check-out with split settlement: under 90 seconds. Post a charge: 3 clicks after typing. Take a payment: 2 clicks after typing the reference. Check out a settled guest: 2 clicks.
- Every interaction under 100 ms; each screen loads in under 1 s.

## Becomes tests
No journey spec of its own: each item names the feature specs that prove it (API tests under `apps/api/src/`, browser specs under `apps/web/e2e/`). Mr Mensah's check-in and routing also run end to end in `apps/web/e2e/journeys/golden-thread.spec.ts` (hop 4).
- PIN sign-in lands on #30 with "Business date 25 Nov 2026"; audit has `member.signed_in_with_pin` with the device id (`apps/api/src/devices/devices.test.ts`, `apps/web/e2e/devices.spec.ts`).
- Take payment is disabled until a shift is open; the opening float is stored (`apps/api/src/cash/shifts.test.ts`, `apps/api/src/cash/open.concurrency.test.ts`, `apps/web/e2e/cash.spec.ts`).
- Check-out of Mr Ajibola splits across POS terminal (RRN required) on Folio A and Settle to Acme on Folio B; settlement checks Acme's exposure against its limit under the account lock and issues KHL-000119 with no shift on the city ledger payment; over the limit needs a reason and an approval (never Chiamaka's own); two hotels settling Acme at once can't both pass over the limit (race); a reverse check-out voids the invoice and the next number follows (`apps/api/src/city-ledger/*.test.ts`, `apps/web/e2e/city-ledger.spec.ts`).
- Room move records reason and before/after; 503 can't go OOO while occupied; once OOO it is removed from Executive King availability for 25–26 Nov (the work order link comes with Stage 2) (`apps/api/src/rooms/out-of-order/out-of-order.test.ts`, `apps/api/src/reservations/assign/*.test.ts`, `apps/web/e2e/tape-chart.spec.ts`).
- A room holds one booking per night (race test); out of order is refused while a booking is assigned and when a night would go short, and reduces rooms left on New reservation; assigning offers only the booked room type, and another type only as an upgrade when the booked type is full; an upgrade at the booked price over 12% needs Tunde's PIN; a booking from the chart can't start on a night the room isn't free; Mark clean works offline and syncs (`apps/api/src/rooms/*/*.test.ts`, `apps/api/src/reservations/assign/*.test.ts`, `apps/web/e2e/tape-chart.spec.ts`).
- A phone booking locks and decrements Deluxe King for each night and stores plan price and terms; the last-room race books once; a discount over the limit is refused without an approval and booked with one (`apps/api/src/reservations/*.test.ts`, `apps/api/src/approvals/*.test.ts`, `apps/web/e2e/reservations.spec.ts`).
- Walk-in decrements Standard Queen availability for both nights in one transaction; a concurrent walk-in for the last Standard Queen fails cleanly (`apps/api/src/reservations/check-in/*.test.ts`, `apps/web/e2e/front-desk.spec.ts`).
- A 15% discount is refused for front desk alone and succeeds with Tunde's PIN; the audit event carries reason, actor and approver; Tunde can't approve his own (`apps/api/src/approvals/*.test.ts`, `apps/web/e2e/approvals.spec.ts`, `apps/web/e2e/reservations.spec.ts`).
- An approval is used once and only for the stay it was given for; a request to Tunde's inbox is approved from his phone and the booking completes (`apps/api/src/approvals/*.test.ts`, `apps/web/e2e/approvals.spec.ts`).
- Extending locks the new night, keeps the booked nights' prices and prices the new one at today's rate; a late cancellation records the first-night penalty; a waiver is refused for front desk alone and succeeds with Tunde's PIN, with both names in the audit event (`apps/api/src/reservations/change/*.test.ts`, `apps/web/e2e/modify-cancel.spec.ts`).
- Transfer payment requires a reference and appears in the matching queue (brick 11); a reference is used once in the group; check-out waits for a manager's confirmation, never the taker's (`apps/api/src/folios/folios.test.ts`, `apps/web/e2e/check-out.spec.ts`).
- A transfer whose reference is on the imported statement is matched and passes check-out without a manager; nobody matches their own; a matched payment can't be voided (`apps/api/src/matching/*.test.ts`, `apps/web/e2e/matching.spec.ts`).
- A charge stores its tax lines (net + lines + rounding = gross), Undo within 8 seconds, void with a reason, moves to Folio B; postings and payments can't be updated or deleted; a split of US$ cash and POS gives change in naira; a refund above ₦20,000.00 needs Tunde; Deposits held, penalties posted from deposits and forfeits; the shift's expected includes the payments (`apps/api/src/folios/*.test.ts`, `apps/api/src/deposits/*.test.ts`, `apps/web/e2e/folio.spec.ts`).
- Paystack (brick 11b): webhook signature (valid, tampered, wrong key, unknown token), verify-before-record, duplicate and racing events record once, test mode refused on a live hotel, fallback when Paystack doesn't answer, check-out refused while waiting, never counted, never voided, never in the matching queue (`apps/api/src/paystack/*.test.ts`, `apps/api/src/integrations/paystack/*.test.ts`, `apps/web/e2e/paystack.spec.ts`).
- Check-in needs the stay covered (brick 13b): refused `NOT_COVERED` with nothing paid; covered by a payment, a confirmed or matched transfer (a typed one doesn't count), a Paystack request waiting, or the company's credit left; Pay later approved by a GM or finance with a reason, never one's own, used once and for less after a part payment, asked again when more is owed; two check-ins can't both spend an account's last credit; an extension of an in-house stay is checked, shortening isn't; an offline check-in that syncs not covered is accepted and reported (`apps/api/src/reservations/cover/cover.test.ts`, `apps/web/e2e/stay-covered.spec.ts`, `apps/web/e2e/front-desk.spec.ts`).
- Check-in of a Ghanaian guest shows the foreign national fields; the passport number is masked in the UI and never returned in plain text (`apps/api/src/guests/registration/*.test.ts`, `apps/web/e2e/front-desk.spec.ts`, golden thread hop 4).
- Routing (Room nights, from Acme's Pays for at booking) sends the room charge to the Acme folio and extras to the guest folio; no room charge exists before night audit (`apps/api/src/corporate/booking.test.ts`, golden thread hops 4 and 8).
- Blind count hides the expected amount until submission; a non-zero variance requires a reason (`apps/web/e2e/cash.spec.ts`).
- No procedure returns expected figures for an open shift; a submitted count can't change (trigger); one shift not closed per drawer and per person (race); a difference needs a reason, above ₦5,000.00 an approval that Chiamaka can't give herself; foreign cash stores the rate (`apps/api/src/cash/**/*.test.ts`, `apps/web/e2e/cash.spec.ts`).
- Offline: check-in of an assigned arrival queues and syncs; walk-in is disabled with its reason (`apps/api/src/reservations/check-in/check-in.test.ts`, `apps/web/e2e/front-desk.spec.ts` "checks in an assigned arrival offline").
- Check-in needs the rule set's fields and the ID photo, and refuses a stay not arriving today; a foreign national's passport is never returned in plain text; a dirty room is allowed with the warning; in-house moves keep past nights in the old room and set it dirty; walk-in books and checks in in one transaction and two check-ins into one room fail cleanly; reversal is GM-only, never your own, and an exception (`apps/api/src/reservations/check-in/*.test.ts`, `apps/api/src/guests/registration/*.test.ts`, `apps/web/e2e/front-desk.spec.ts`).

## Open questions
- *Settled (brick 8):* **the Okoro family in a Standard Queen (step 7):** Standard Queen has a sofa bed (2 adults, 2 children), so they fit 302.
- **Is the front desk PC a shared device** (PIN sign-in) or a personal device (password + 2FA)? (Settled: front desk PCs are one of the three shared-device kinds, with PIN sign-in. Decision 0022.)
- *Settled (rate plans spec):* Acme's **Executive King rate** (₦180,000.00, plan `ACME`) is room only; breakfast goes on the guest folio.
- *Settled (rate plans spec):* a rate that includes breakfast (Acme's Deluxe King ₦130,000.00, plan `ACME-BB`) carries a **meal allocation** (₦18,000 per room per night) that night audit posts to food; the rest is rooms revenue.
- The 502 departure needs a **second Acme guest**; the demo world names none. *Answered for Stage 1:* 503's guest is Mr Emeka Kalu, arriving 25 Nov, moved to 501 (brick 7 seed); brick 8 makes him in house 23–27 Nov (done).
- *Settled (owner, 28 Nov 2026), superseded (owner, 30 Nov 2026, decision 0037):* a transfer not confirmed doesn't cover a check-in, and the guest can't check out until a GM, finance or the owner confirms it (brick 10); no key is recorded until key cards after v1.
- *Settled (owner, 29 Nov 2026, city ledger spec question 1):* Acme's credit check counts what it owes with every company of the group **plus** in-house charges on its open company folios at every hotel (balances and nights slept not yet posted) plus this bill; over the limit needs a reason and a GM's, finance's or the owner's yes.
- *Settled (owner, 29 Nov 2026, question 2):* a basic city ledger came into Stage 1 (brick 12): corporate accounts, settle to company at check-out with a numbered A4 invoice, receipts from bank lines and statements. E-invoicing, allocation and credit notes are Stage 5.
- *Settled (brick 8):* the 60-second walk-in is measured from W to the toast, including the registration and the card's print request, excluding payment and the approver's wait.
- *Settled (brick 8):* the ECOWAS visa exemption is a fixed option ("Not required · ECOWAS citizen"), offered to ECOWAS nationals only, from a list kept as data.
