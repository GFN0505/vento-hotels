# Faults and work orders

- **Status:** built (Stage 2 brick 7)
- **Stage:** 2
- **Module:** Housekeeping & Maintenance
- **Walkthroughs:** `room-attendant-shift.md` step 6, `front-desk-morning.md` step 6
- **Screens:** #13 `MaintBoard` (the work orders board and its side panel), #12 `HKRoom` (Report a fault)
- **Decisions:** plan ⚑ 7 (faults offline), ⚑ 10 (permissions), ⚑ 13 (cost and note on resolving) in [stage-2-plan.md](stage-2-plan.md); decision 0009 (outbox); decision 0031 (private photos); builds on Stage 1 out of order and [stage-2-attendant-rooms.md](stage-2-attendant-rooms.md)

## Problem
A broken AC in 503 travels by phone call: Blessing tells Grace, Grace calls the desk, the desk calls maintenance, and nobody knows whether it was fixed. The desk sells or moves guests into a room with a known fault, and the out-of-order period on the tape chart has no record of why or when the job is done.

## Persona and job
Blessing (room attendant) reports the fault from the room in under 30 seconds, often with no signal. Sani Bello (maintenance) works the board. Tunde (GM) sees what is open and urgent and puts a room out of order from the work order. Chiamaka (front desk) sees a wrench on 503 before she gives it to a guest.

## Success looks like
- Report a fault with a photo in 30 seconds, online or offline.
- Maintenance sees it on the board within 5 seconds of it reaching the server.
- The desk sees a wrench on the room until the job is resolved.
- Out of order from a work order uses the Stage 1 rules (no booking on the room, no overbooking) and is linked to it.

## User flow
1. **Report a fault** sits on the attendant's room page (My rooms › room), on the room card of the housekeeping board, and as **New work order** on the maintenance board (which can also pick an area that isn't a room).
2. The sheet: **What** (AC, Plumbing, Electrical, TV & internet, Door & lock, Furniture, Other), a few quick picks per category ("Not cooling", "Leaking", "No hot water"…) that fill **What's wrong** (2–120 characters), **Urgent** (off by default), an optional **Photo** (camera or file; downscaled on the phone to 1600 px JPEG, at most 5 MB). **Send**.
3. Toast "Work order WO-0013 · Room 503 · AC not cooling" online, or "Saved on this phone · sends when you're back online" offline (⚑ 7: the fault goes through the outbox with its photo; putting the room out of order still needs a connection).
4. **Maintenance board** (`/maintenance`): columns **Open**, **Assigned**, **In progress**, **Resolved today**; chips All areas, Rooms, Public areas, Kitchen, Plant & power, **Mine**. Header "6 open · 2 urgent · 2 rooms out of order". Cards: "503 · AC not cooling", Urgent, Occupied/Vacant for rooms, reporter and time, the number and age; assigned cards show the assignee; rooms out of order show "OOO to 27 Nov". Refreshes every 5 s. On a phone the columns become a status chip row.
5. A card opens the side panel: details, photo (a 60-second link), history, and the actions for its status:
   - Open: **Assign to** (people at the hotel who hold `work_order.manage`: maintenance, the GM, the owner) or **Start** (takes it).
   - Assigned: **Start**, **Assign to** someone else.
   - In progress: **Resolve** with a note (required, 2–300) and an optional cost (₦, ⚑ 13).
   - Resolved: **Close** or **Reopen** (back to in progress, with a note).
   - Any room work order not closed: **Put out of order** (dates from today, Back in service, reason from the category, note from the work order) through the Stage 1 service; refusals read as in Stage 1 ("503 has Emeka Kalu on 25–27 Nov. Move the booking first."). Once linked: "Out of order to 27 Nov". Resolving offers **Back in service today** (on by default) when the room is out of order from this work order.
6. **Wrench:** a room with a work order not yet resolved shows a wrench with its title on the board tile and room card, on the front desk Arrivals and In house rows, and beside the room on the tape chart.

## Rules
- Status `open → assigned → in_progress → resolved → closed`; Start from open is allowed; Reopen is resolved → in_progress. Closed leaves the board.
- Start on a work order assigned to someone else takes it over (it becomes the starter's); `work_order.started` records who had it before. Once in progress, a second Start by someone else is refused with who started it.
- Numbered per hotel, `WO-0001` upward, never reused.
- Area: `room` (with a room of the hotel) or `public`, `kitchen`, `plant` with a location (2–60 characters).
- Priority `normal` or `urgent`; urgent sorts first, then oldest.
- A report is idempotent on its client id (an outbox resend finds the first result).
- One photo per work order, JPEG only (the phone re-encodes it), private bucket, metadata stripped, 5 MB cap; a report whose phone time is over 7 days old or in the future is dated at the server's time; viewing is a 60-second link for `work_order.manage`, or the reporter while they hold `work_order.report`. A photo stored for a report that then fails is deleted.
- Cost is money (`numeric(14,2)`, NGN); the note and cost are kept on the work order.
- Out of order made from a work order stores `work_order_id` on the period; ending or changing it keeps the link.
- Every write is audited: `work_order.reported`, `.assigned`, `.started`, `.resolved`, `.reopened`, `.closed`, and the Stage 1 `room.out_of_order_*` events carry the work order number.

## Permissions (⚑ 10)
- `work_order.report` — every operational role: owner, group admin, GM, front desk, housekeeping supervisor, room attendant, maintenance, F&B manager, cashier, waiter, storekeeper. Works in a PIN session.
- `work_order.manage` — maintenance and GM (owner and group admin through their full access). Put out of order also needs `room.out_of_order`, which maintenance and GM have.
- The server checks both and the hotel scope on every call.

## Edge cases
- Offline report for a room that was archived meanwhile: refused on sync, shown in the Sync queue with Discard.
- Two people start the same work order: the second sees "Sani B. already started this."
- Put out of order while a guest is in the room: Stage 1's refusal; move the guest first (no inline move in this brick).
- A resolved work order with the room still out of order from another reason: Back in service isn't offered.

## Out of scope (post-go-live)
- Notifying maintenance of a new fault: one `notifyInEvent` call and a `work_order_reported` kind once brick 6 (#65) lands.
- The List view, Assets & power, preventive maintenance, parts from the store (Stage 5), several photos, SLA timers, moving the guest from the panel, guest app reports.
