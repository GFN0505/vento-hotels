# Room attendant's shift

## Who, goal, device, stage
- **Who:** Blessing Udo (room attendant, `room_attendant`), with Grace Akpan (housekeeping supervisor, `housekeeping_supervisor`). Tunde Bello (GM) and Chiamaka Eze (front desk, morning) see the results.
- **Goal:** clean her rooms on floors 4 and 5 in the right order, record what she finds (minibar, faults, lost property, room checks), and get rooms to `inspected` fast enough for an early arrival.
- **Device:** a shared housekeeping phone (mid-range Android) registered to Kora Victoria Island. Grace uses a second shared phone. Chiamaka is on the front desk PC.
- **Stage:** 2 (Housekeeping & maintenance).
- **Screens:** 22 (shared device sign-in), 12 (housekeeping board and attendant view, supervisor inspection), 39 (room checks, discrepancy alert, lost and found), 13 (maintenance work orders and the power log), 30 (arrivals with room readiness), 20 (leakage: room discrepancy alert), 29 (notifications), 36 (sync queue), 28 (audit drawer on a room).

**Setting:** Wednesday 25 Nov 2026, Kora Victoria Island, business date 25 Nov 2026. Shift 07:00–15:00. Grace assigned the day's rooms on the board (screen 12) at 06:45. Blessing has 8 rooms on floors 4 and 5 (Deluxe King on 4, Executive King on 5). The stayovers are dirty because last night's audit turned every occupied room dirty (one audited change per room). **Built (Stage 2 brick 1):** the room status board at Housekeeping shows every room by floor with these statuses, Rush on 502 (an arrival in a dirty room), and marks rooms clean or dirty one at a time or in bulk; **Built (Stage 2 brick 2):** Grace assigns rooms on the board (Select rooms → Assign to), each tile names its attendant, the Unassigned chip shows what's left, and "Attendants on shift" shows Blessing's 8 rooms and 9.5 credits; the seed holds this morning's assignment; **Built (Stage 2 brick 3):** steps 1–4, 11–13 and the DND and "guest still in" cases: on the housekeeping phone Blessing opens on **My rooms** (`/my-rooms`), works her rooms in the server's order with Start, the room type's checklist and Done, marks Do not disturb, and ends her shift; Start, Done and DND go through the outbox. The demo seed's rooms follow the real date, so its morning differs from the table below (which rooms are due out, which have arrivals); the order rules are the same, and the guest staying on in one of her rooms is a VIP. Executive King has the walkthrough's own checklists; other types use the standard ones. **Built (Stage 2 brick 7):** step 6 and reporting a fault offline (step 11): **Report a fault** on her room page, the work orders board at Maintenance for Sani Bello (maintenance) and the GM, and the wrench for the desk. **Built (Stage 2 brick 4):** steps 9–10 and "Inspection fails twice": Grace opens **Inspections** (`/inspections`, or **Inspect** on a done room's card on the board), goes through the room type's checklist item by item (Pass or Fail) and taps **Pass · 502 inspected** or **Send back to Blessing · 1 item** with a note; both work offline through the outbox.

| Room | Front office | Housekeeping | Why it is where it is |
|---|---|---|---|
| 502 | vacant (checked out 07:40) | dirty | Departure (Acme Energy guest); Mr Daniel Mensah (Acme Energy Ltd) arrives early, ETA 11:30 |
| 404 | vacant (checked out 07:10) | dirty | Departure |
| 504 | occupied, due out 12:00 | dirty | Departure, guest not yet left |
| 405 | occupied | dirty | Stayover, guest flagged VIP |
| 402 | occupied | dirty | Stayover |
| 503 | occupied | dirty | Stayover |
| 401 | occupied | dirty | Stayover |
| 403 | vacant | dirty | Departure from yesterday, not turned |

## The walkthrough

1. **PIN sign-in (07:02).**
   - *Does:* picks up the housekeeping phone, taps her avatar on the lock screen, enters her 4-digit PIN.
   - *Sees:* "My rooms · 8" for floors 4 and 5, with the time and "Kora Victoria Island". **As built (Stage 2 brick 13):** she opens on Home, "Your rooms today": a ring "0 of 8", the **Next room** card (502, **Arrival waiting**, "Departure clean · arrival today") and **Open room 502**, which opens it in My rooms; **After that** lists the rest in My rooms' order. Offline the Home keeps its copy and says "2 changes waiting to sync".
   - *Behind the scenes:* the PIN is checked against the cached salted hash on the device (screen 22); nothing is sent. A `member.signed_in_with_pin` audit event records Blessing, the device and the property. Reference data (her assignment, room statuses, minibar price list) is already cached for offline use.

2. **Her rooms in order.**
   - *Does:* reads the list.
   - *Sees:* 502 at the top with an "Early arrival 11:30" tag, then 404, 403, 504 ("Due out 12:00 · guest still in"), then stayovers with 405 first ("VIP"), then 402, 503, 401. Each row shows room, type, front office status, housekeeping status and any guest note ("Extra pillows" on 405).
   - *Behind the scenes:* ordering is departures first, then stayovers; within each group, early arrivals and VIPs move up; departures not yet vacated drop below vacated ones. The order is computed on the server and kept on the phone; the room she is cleaning stays on top, and only her own Start, Done or DND moves a room. As built, the rush tag reads "Rush" with "arrival today" (no ETA is stored yet), and room number breaks ties (so 403 before 404, and 401, 402, 503 among the stayovers); rooms already clean come after the stayovers. Guest notes such as "Extra pillows" aren't shown yet.

3. **Start room 502 (07:05).**
   - *Does:* taps 502, then **Start**.
   - *Sees:* the checklist for an Executive King departure (strip bed, bathroom, restock amenities, minibar check, AC and lights check, floor) and a running timer.
   - *Behind the scenes:* assignment status `pending → in_progress`; Grace's board shows 502 "In progress · Blessing U.". Audit event `room.cleaning_started` with device and time.

4. **Checklist and Done (07:38).**
   - *Does:* ticks each item, taps **Done**.
   - *Sees:* "Room 502 · clean · waiting for inspection". Next room 404 opens.
   - *Behind the scenes:* housekeeping status `dirty → clean` through the room status service (source `attendant`), assignment `in_progress → done`; `room.cleaning_done` records the minutes and how many checklist items were ticked. Grace's board tile reads "Done · Blessing U.". Grace gets a notification (brick 6) that 502 is ready to inspect and flagged for an early arrival. Front desk still sees 502 as "Clean, not inspected", so it is not yet offered first for check-in.

5. **Minibar in a stayover (09:15, room 405).** **Built (Stage 2 brick 10), except stock.**
   - *Does:* in 405 (My rooms › 405), under the checklist in **Minibar used**, taps + twice on Coca-Cola (₦2,500) and + once on Cashew nuts (₦5,000), then **Post ₦10,000.00 to room 405**.
   - *Sees:* "Posted ₦10,000.00 to room 405"; the card goes back to 0. With no signal: "Saved on this phone · sends when you're back online", and "Saved on this phone" on the card until it is sent.
   - *Behind the scenes:* one command (`minibar.post`, through the outbox, its key made on the phone) names the room and the stay the phone saw in it. The server prices each item from Kora Victoria Island's minibar price list (Settings › Housekeeping, all-in prices, decision 0032) and posts two desk charges `minibar` on 405's Folio A for business date 25 Nov 2026, "Minibar · Coca-Cola × 2" ₦5,000.00 and "Minibar · Cashew nuts × 1" ₦5,000.00, department `beverage` (plan ⚑ 14), each with its item's tax category (drink, food) and VAT, Lagos consumption tax and service charge backed out of the price as stored tax lines. If the stay routes everything to a company, they go to Folio B instead (extras normally stay on the guest folio). The audit event `minibar.posted` names Blessing, the phone, the room, the lines and the total; the desk can void a line with a reason like any charge. Stock is deducted from the housekeeping store from Stage 5.

6. **Reports an AC fault (09:50, room 503).** **Built (Stage 2 brick 7).**
   - *Does:* in 503 (My rooms › 503), taps **Report a fault**, picks "AC", the quick pick "Not cooling", takes a photo of the unit display, taps **Send**.
   - *Sees:* "Work order WO-0013 · Room 503 · Not cooling" (or, with no signal, "Saved on this phone · sends when you're back online", then the same line once it's sent).
   - *Behind the scenes:* the report goes through the outbox with its photo (downscaled on the phone to 1600px JPEG, no metadata) and a key made on the phone, so a resend finds the first work order. It is created `open`, numbered per hotel, with room 503, category, priority (normal by default; the attendant can mark it urgent), the photo in the private bucket and Blessing as reporter; audit event `work_order.reported`. Sani (maintenance) sees it on the work orders board (`/maintenance`, screen 13) within 5 seconds. Chiamaka sees a wrench on room 503 in Arrivals and In house (screen 30), on the housekeeping board and on the tape chart, so she can warn the guest or offer a move. The room stays `occupied` and is not put out of order unless maintenance does so from the work order. (Telling maintenance with a notification comes with brick 6.) Demo: sign in as Sani Bello to see the seed's work orders (702's AC, urgent, guest in).

7. **10:00 room check: the skipper in 406.**
   - *Does:* at 10:00 My rooms shows "Room check due · floor 4". She opens it (screen 39, **Room checks**: "Room check · floor 4 · 10:00", "7 of 14", "Knock, look, and mark what you see.") and walks the floor, tapping **Occupied** or **Vacant** for every room, including rooms not assigned to her (rooms out of order tonight aren't listed). At 406 the bed has been slept in and two towels are used. She taps **Occupied**, then **Submit room check** (it says "· 5 left" until every room is marked). (A photo per room isn't built yet.)
   - *Sees:* "Room check sent · 14 rooms · 1 difference", and floor 4 reads "Sent 10:03 · Blessing Udo". With no signal: "Saved on this phone · sends when you're back online".
   - *Behind the scenes:* the check goes through the outbox with the phone's time, and the server compares her marks with front office status **at that time** (Stage 2 brick 8). Room 406 is `vacant` + `inspected` in the system, found used: a **skipper**. 406 goes `dirty` at once through the room status service (it is still vacant). Tunde (GM) sees it on Leakage (screen 20) under **Open room discrepancies**: "Room 406 · shown vacant, found used at 10:00 (attendant: Blessing Udo)" with **Resolve**, and in his bell (and the owners') at once: "Room 406 · shown vacant, found used at 10:00". Blessing's view does not say "skipper" or accuse anyone. It stays open until Tunde resolves it with a reason (Blessing can't: nobody resolves their own check), holds tonight's audit until then, and appears in tomorrow's owner's daily report either way. Audit events `room_check.submitted`, `room_discrepancy.created`, `room.status_changed` (source `room_check`). The demo seed has this check already done, so Tunde finds 406 open on Leakage.

8. **Lost and found (10:40, room 403).**
   - *Does:* cleaning 403, she finds a silver wristwatch in the bedside drawer. Taps **Lost & found** beside Report a fault on the room page (screen 12; the room is filled in), adds a photo, types "Silver wristwatch, bedside drawer" in **What is it**, taps the suggested storage place "Housekeeping office, shelf B", leaves **Contains ID documents** at No and taps **Log item**.
   - *Sees:* "Logged LF-0006 · Silver wristwatch, bedside drawer", and under the buttons a **Lost & found** card: "Silver wristwatch, bedside drawer · Housekeeping office, shelf B · 403 · Found 10:40 · LF-0006". With no signal: "Saved on this phone · sends when you're back online", and the card says "Saved on this phone" until it is sent. **Lost and found** in the menu (screen 39) lists the hotel's held items: "Kora Victoria Island · 5 items held · 2 due to dispose", the passport found in the lobby first ("ID document · return or destroy"), then "LF-0006 · Kept · 90 days left".
   - *Behind the scenes:* a lost and found item (Stage 2 brick 11): found by Blessing, room 403, storage place, status `stored`, kept until the found date + the group's 90 days. It is linked to the guest who was in 403 when she found it (else the last stay to leave 403 within the 3 days before), so Grace and the front desk see the guest and booking number to call; Blessing never sees the guest. It goes through the outbox with the phone's key, so a resend never makes a second item; the photo is downscaled on the phone, checked and stripped of its metadata by the server and kept in the private bucket (60-second links). Audit event `lost_item.logged`. Later Grace records it **Returned** (to whom, how they proved it), or, once due, **Dispose**; nobody disposes an item they logged, and ID documents are only ever returned or destroyed, their photo deleted then. In the demo seed 403's guest is still in (a stayover), so the watch links to that stay.

9. **Grace inspects (10:50–11:10).**
   - *Does:* on her own shared phone (PIN sign-in), opens **Inspections** ("Inspections · 2": 502 first, Rush, "Cleaned by Blessing U. · 07:38 · arrival today"). Passes 502 with every item on Pass. Opens 404, sets "Bathroom: clean and restock" to Fail, writes "Hair in shower drain. Bath mat missing." and taps **Send back to Blessing · 1 item**.
   - *Sees:* 502 under **Inspected**; 404 under **Sent back** with what failed. On the board: "Inspected · Blessing U." on 502, "Sent back · Blessing U." on 404, and "1 sent back" beside Blessing in Attendants on shift.
   - *Behind the scenes:* 502 `clean → inspected` through the room status service (source `inspection`), assignment `done → inspected`, `room.inspection_passed`. 404 back to `dirty`, assignment `done → reclean` with the failed item and the note, `room.inspection_failed`; it reappears on Blessing's list right under the room she is cleaning ("Sent back · Bathroom: clean and restock · Hair in shower drain…", **Start again**), with the notes on top of its page. Both name Grace. Nobody inspects a room they cleaned themselves. Blessing's bell shows "Room 404 sent back by Grace Akpan" with the notes and **Open room 404** (the kind is registered in Stage 2 brick 6; inspections send it).

10. **Front desk sees 502 ready (11:10).**
    - *Does:* Chiamaka has Mr Mensah's arrival open.
    - *Sees:* room 502 now "Vacant · inspected" with a green tile; it is the first suggestion in room assignment (screen 6). At 11:35 she checks him in.
    - *Behind the scenes:* the status change reached the front desk through the normal data refresh (target below); the room status board refetches every 5 seconds. Blessing redoes 404 by 11:30; Grace passes it at 11:45.

11. **Power cut (12:10–12:55).**
    - *Does:* the grid drops; the generator takes about a minute and the Wi-Fi router stays down for 45 minutes. Blessing keeps working: Start/Done on 504 (guest left at 11:55) and 402, the checklist, a minibar posting in 402 (Chivita juice ×1, ₦3,000.00).
    - *Sees:* the offline banner "Offline — changes will sync when you're back online", a sync count "3 waiting", and "Saved on this phone" on 504 and 402 (built: My rooms counts "2 saved on this phone"; the top bar's **Offline** chip shows "2" and opens the **Sync queue**, as does **See what's waiting** on the banner: "Waiting to sync · nothing to do" lists 504 and 402 with the time each was saved, and **Sync now** is disabled until the connection is back).
    - *Behind the scenes:* each action is a command in the IndexedDB outbox with a UUID v7, idempotency key, `deviceId`, `memberId` and device time. Allowed offline per the offline-sync skill: room status changes, assignment progress, inspection results, minibar consumption, lost and found. The minibar posting is allowed only because 402's guest is in the phone's saved My rooms list (built: without a guest there, offline, the card says "Needs a connection"). When the router returns at 12:55, the queue flushes in order; the minibar charge posts to business date 25 Nov 2026 (not yet closed). Room status uses last-writer-wins by timestamp.
    - *Meanwhile in the plant room (Stage 2 brick 12, built):* Sani Bello (maintenance) logs the generator through the cut on his phone, with no signal: **Maintenance › Assets & power › Log today's readings** (today's figures so far: grid 7 h, generator 11 h, solar 150 kWh, diesel used 590 L, tank dip 18,600 L). The sheet says "Saved on this phone. It will be sent when the connection is back." and today's card shows **Saved on this phone**; at 12:55 it syncs ("Saved the power log for 25 Nov"). Tunde sees the tiles move: 5,600 L used over 7 days, the tank at 62% (about 23 days), and diesel per occupied room against his ₦11,000.00 target once night audit closes the day. Saving the date again replaces the reading (audited with before and after); a reading from before someone else's later one changes nothing and the Sync queue says so ("Power log 25 Nov not changed: Tunde B. saved a later reading, so it was kept."). Had Sani corrected yesterday's diesel, already closed by night audit, the sheet would ask for a reason and Adaeze would see it on her morning report as Power log changed after night audit.
    - *Allowed offline too (Stage 2 brick 7, plan ⚑ 7):* **Report a fault** works with no connection: the fault and its photo wait in the outbox and are sent when the router returns. Putting the room out of order from the work order still needs a connection. Front desk cannot see the new statuses (or the wrench) until sync.

12. **Device left signed in (13:00).**
    - *Does:* Blessing goes for lunch with the phone on the trolley, still signed in.
    - *Sees (on return):* the lock screen with "Blessing was signed out. Tap your name to sign in." (housekeeping phones sign out after 5 minutes idle). She signs in again with her PIN at 13:40.
    - *Behind the scenes:* auto sign-out ends her session after the configured idle time; the outbox and cached data stay on the device (they belong to the device and property). Any action taken while she is signed out would need a PIN, so nothing can be done in her name. Sign-out and sign-in are audit events.

13. **End of shift (14:50).**
    - *Does:* finishes 401, taps **End shift**.
    - *Sees:* "8 of 8 done", "7 inspected · 1 waiting for inspection", and a warning only if changes are still waiting to sync. **Sign out** locks the phone.
    - *Behind the scenes:* assignment summary for the shift (rooms, times, credits per room type) is available to Grace and on the room status report.

## What can go wrong
- **Wrong PIN:** "Wrong PIN. 4 tries left." After five wrong tries: "Too many wrong PINs. Try again at 07:17, or ask a manager to reset your PIN." The lockout counts locally and syncs.
- **Guest still in a departure room:** 504 shows "Due out · guest still in". Tapping Start asks "Guest may still be in the room. Start anyway?" (**Start anyway** / **Not now**) and records the answer on `room.cleaning_started`.
- **Do not disturb on a stayover:** on the room's page she taps **Do not disturb**; the room moves to the end of the list ("Do not disturb · 09:40") and Grace's tile reads "DND · Blessing U.". **Try again · Start** later clears it.
- **Room moved to Peter while she was offline:** her queued Start is refused at sync ("403 is Peter E.'s room today. Ask your supervisor.") and stays on My rooms for her to read and dismiss. The **Sync queue** shows it too under **Needs you**, with **Retry** (if Grace gives the room back) and **Discard…** ("Vento never recorded this change.").
- **Minibar for a guest who has checked out:** **Built (Stage 2 brick 10).** A room whose guest checked out today shows the card with "Guest left today. Charge goes to the front desk to settle." The item goes to the departed stay's folio only if it is still open (a group's master folio); otherwise nothing is posted and it is a **late charge**: "Room 403: sent to the front desk as a late charge". Chiamaka sees "Late charges · 1" on Departures ("Room 403 · Minibar ₦4,500.00 · Blessing Udo · 13:52") and **Resolve**s it as collected at the desk (her own charge or payment) or written off, with a note (`late_charge.resolved`). Offline, the card needs the guest in the phone's saved list.
- **Inspection fails twice:** the room stays `dirty`; Grace sees a count of failures per attendant on the board ("2 sent back" in Attendants on shift) and "Sent back once today. Last time: …" when she opens it again.
- **Room check skipped:** if no one submits the 10:00 check by 10:30, Grace and Tunde see "10:00 room check not done · floor 4" on the housekeeping board (until 16:00, when the 10:00 check is missed and the 16:00 one is due), and once in their bell within 5 minutes of 10:30.
- **Skipper on a room front desk just checked in:** if 406 was checked in between 10:00 and the comparison, the server compares against status at the check time and does not raise a false alert.
- **Sync conflict after the power cut:** if front desk put 402 out of order while Blessing was offline, her `clean` is applied as 402's housekeeping status but the room stays out of order (out of order is a dated period; the server wins on availability), so there is nothing to resolve. If someone changed 402's status after her mark (Grace marked it dirty at 12:41), her mark is kept in history but not applied, and the **Sync queue** (screen 36) says so as a fact under **Needs you**, badge **Changed meanwhile**: "402's status changed to dirty by Grace Akpan at 12:41 after your change at 12:35. Kept as dirty." **OK** clears it; there is nothing to discard.
- **Device revoked mid-shift:** her session ends at next contact; nothing queued is sent under her name. Built today: her changes stay on the phone, waiting, until she signs in on it again, and a queued check-in loses its sealed ID details and waits in the sync queue as "didn't sync before signing out". A manager's list of a revoked device's queue is post-go-live.
- **Phone battery dies offline:** the outbox is in IndexedDB and survives; it flushes when the phone is charged and back online.

## Targets
- PIN sign-in to "My rooms" in under 3 seconds, offline too.
- Start and Done: 1 tap each. Minibar posting: 3 taps or fewer. Fault report with photo: under 30 seconds.
- Room check: 1 tap per room; a floor of 20 rooms in under 5 minutes of tapping.
- Status change visible to front desk and Grace within 5 seconds when online.
- Skipper alert reaches the GM within 1 minute of the room check being submitted.
- Outbox drains within 30 seconds of reconnecting for a queue of up to 50 commands.
- Works on a 375px-wide screen with one hand; touch targets at least 48px.

## Becomes tests
`apps/web/e2e/journeys/room-attendant-shift.spec.ts`, on the demo seed:
- PIN sign-in on a registered shared device; wrong PIN shows the right copy; audit event `member.signed_in_with_pin` with device id.
- Room order is 502 (early arrival) first, departures before stayovers, VIP 405 first among stayovers, 504 (still occupied) below vacated departures.
- Start → Done moves 502 to `clean` and the assignment to `done`; the board shows it.
- Minibar posting creates a folio charge on 405 with separate tax lines and business date 25 Nov 2026 (built: `e2e/minibar.spec.ts` until this journey file is written); stock deducted (Stage 5, `fixme`).
- Fault report creates an `open` work order for 503 visible on the maintenance board and on the front desk room drawer.
- Room check marking 406 occupied while it is `vacant` creates a `skipper` discrepancy on Leakage and in the GM's bell; it cannot be closed without a reason, nor by Blessing.
- Grace fails 404 with notes → `dirty` and back on Blessing's list; passes 502 → `inspected`; arrivals shows 502 as ready and first in room assignment.
- Offline (`context.setOffline(true)`): banner shown, Done and minibar queue with "Saved on this device" and a queue count; **Report a fault** is disabled with a reason; back online the queue drains and server state matches.
- Idle for the configured time → lock screen with "Blessing was signed out. Tap your name to sign in."; outbox still present after the next PIN sign-in.

## Open questions
- ~~**Room order rules**~~ Decided (plan ⚑ 6) and built in brick 3: departures first, VIP stayovers first among stayovers, no reordering.
- **Reporting faults offline:** decided (Stage 2 plan ⚑ 7, built in brick 7): reporting a fault is on the offline allow-list; out of order from a work order needs a connection.
- ~~**Photos offline:** lost and found is allowed offline, but the photo needs object storage. Do we queue the image in IndexedDB (size limit, NDPA if it shows a guest's belongings with ID) and upload later?~~ Decided (plan ⚑ 7) and built in brick 11: the item and its photo (downscaled on the phone, up to 5 MB) wait in the outbox and are sent together when the connection is back, then removed from the phone; a refused item drops its photo. ID documents' photos are deleted from storage once the item is returned or destroyed.
- **Room checks offline:** are room check results "room status changes" for the allow-list, and is a discrepancy computed at sync against status at the check time?
- **Permissions for housekeeping roles:** the matrix in `DOMAIN.md` has no rows for minibar posting, lost and found or room checks (fault reports: `work_order.report`, Stage 2 brick 7). Lost and found built in brick 11: `lost_found.log` for everyone who reports faults, `lost_found.manage` for supervisors, the front desk and the GM. ~~Minibar posting writes to a folio (Finance); confirm a room attendant may do it and whether there is a limit.~~ Decided (plan ⚑ 10, ⚑ 14) and built in brick 10: `minibar.post` for attendants, supervisors and the GM, no limit.
- **What the skipper does to 406:** after Blessing marks it used, should 406 move to `dirty` automatically, or stay `inspected` until Tunde resolves the alert?
- ~~**Assignment status on inspection fail**~~ Decided in brick 4: a failed inspection sets the assignment to `reclean` (already in DOMAIN), and Start again takes it to `in_progress`.
- **Auto sign-out time:** built as 90 seconds on restaurant tablets and 5 minutes on front desk PCs and housekeeping phones (decision 0022). Should they be configurable per property?
- **Minibar department and stock:** ~~`beverage` or a separate minibar revenue code~~ `beverage` with each item's own tax category (plan ⚑ 14, built in brick 10); which store the stock comes from (Stage 5).
