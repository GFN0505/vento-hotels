# The attendant's rooms

- **Status:** built (Stage 2 brick 3)
- **Stage:** 2
- **Module:** Housekeeping & Maintenance
- **Walkthroughs:** `room-attendant-shift.md` (steps 1–4, 11–13, What can go wrong)
- **Screens:** #12 `HKAttendant` (My rooms), `HKRoom` (the room: checklist and Done), #22 `LockHK` (the lock screen built in Stage 1 brick 10), `HKSwitch` (the account menu's Lock); Settings › Housekeeping (checklists)
- **Decisions:** plan ⚑ 6, ⚑ 7, ⚑ 10, ⚑ 16 in [stage-2-plan.md](stage-2-plan.md); decisions 0009 (outbox) and 0022 (PIN, 5 minutes idle); builds on [stage-2-assign-rooms.md](stage-2-assign-rooms.md)

## Problem
Grace reads the room list out at 06:45 and then phones the desk all morning about which rooms are ready. Blessing works from paper and nobody sees where she is. She needs her rooms on the housekeeping phone in the right order, one tap to start and one to finish, and it has to keep working through a power cut.

## Persona and job
Blessing Udo (room attendant) on the shared housekeeping phone HK-VI-07, all shift, often with no signal. Grace Akpan (supervisor) and the front desk read the results on the board. A supervisor who cleans uses the same screen for their own rooms.

## Success looks like
- PIN in, and "My rooms · 8" is the first screen.
- Start and Done are one tap each, and the board shows "In progress · Blessing U." within 5 seconds.
- Through a 45-minute cut she keeps working; nothing is lost and the board catches up when the router is back.

## User flow
1. Blessing signs in with her PIN on the housekeeping phone. Room attendants land on **My rooms** (Home sends them there). Supervisors open it from the menu.
2. **My rooms · 8** for the hotel's business date: a progress bar, "2 of 8 done · 1 rush", and her rooms in the server's order (below). The room she is cleaning sits on top with its timer, the checklist and **Done**. Every other row has its number, what kind of clean it is ("Vacant · arrival today · Executive King", "Due out · guest still in", "Stayover · VIP") and **Start**. Rooms done collapse into a **Done** line.
3. **Start** (from the row or the room) marks the room in progress. On a room whose guest hasn't checked out: "Guest may still be in the room. Start anyway?" (**Start anyway** / **Not now**); the answer is recorded.
4. The room: the checklist for its room type and kind of clean (departure or stayover), ticked one by one ("5 of 8"), and **Room clean · send to inspection** at the bottom. Ticks stay on the phone. Done marks the room clean and opens the next room in her list ("502 clean · waiting for inspection").
5. **Do not disturb** (in an occupied room not yet started) moves the room to the end of her list with the time ("Do not disturb · 09:40"); Grace sees DND on the board. Start later clears it.
6. **End shift** shows "8 of 8 done · 7 inspected · 1 waiting for inspection", the rooms not done, and a warning when changes are still waiting to sync. **Sign out** locks the phone.
7. Offline: the banner, "Saved on this device" on the rooms changed, and the sync count. Back online, the outbox sends them in order.
8. **Settings › Housekeeping** adds **Checklists** per room type: departure and stayover, one item per line (1–20 items, 80 characters each). Saved per room type; a room type without its own uses the standard lists.

## Acceptance criteria

### Main path
- `housekeeping.myRooms { propertyId }`: the caller's assignments for the hotel's business date, in order, with each room's type, housekeeping status, front office state (vacant, arrival, stayover, due out), arrival today, VIP, out of order, the checklist items for its kind of clean, and the times started, done and DND. No guest names.
- **Order (⚑ 6)**, worked out on the server and kept on the phone: in progress; vacant rooms to turn (dirty), an arrival today first; departures whose guest is still in, an arrival today first; stayovers, VIPs first; rooms already clean; rooms marked DND (by time); done. Room number breaks ties. No reordering by the attendant. A room with an arrival in a dirty room is **Rush**, as on the board.
- `housekeeping.progress { idempotencyKey, propertyId, assignmentId, step, occurredAt, guestMayBeIn?, checklist? }` with `step`:
  - `start`: `pending` or `reclean` → `in_progress`; clears DND. Already in progress: nothing changes (`unchanged`).
  - `done`: `pending` or `in_progress` → `done`, and the room `dirty → clean` through the Stage 1 room status service (source `attendant`, the device's time decides, as for every mark). Already done: `unchanged`.
  - `dnd`: `pending` only; records the time.
  - Anything else answers in plain words ("502 is already inspected.").
- Every assignment change is one transaction holding the hotel (share) and the advisory lock `hk-assign:<propertyId>:<shift>` (as `housekeeping.assign`), so a supervisor can't move a room mid-Start.
- Done keeps how many checklist items were ticked ("6 of 8") in the audit event; unticked items don't block Done (the inspection is the check).
- The board's tile reads "In progress · Blessing U.", "DND · Blessing U." or "Done · Blessing U."; the room card says the same with the time.
- Checklists: `housekeeping.setChecklist { propertyId, roomTypeId, kind, items }`; the settings read returns each room type's departure and stayover lists (its own, or the standard ones).

### Organization isolation
- Assignments, rooms, room types and checklists come from the caller's organization only; another group's ids answer "not found". An idempotency key is looked up within the organization only.

### Property scoping
- The hotel must be within the caller's access (a PIN session: the device's hotel). The assignment must be at that hotel and the caller's own: "502 is Peter E.'s room today."

### Permissions, limits and approvals
- New permission `housekeeping.clean` ("Work my rooms: start, done, do not disturb"): room attendant and housekeeping supervisor (⚑ 10), owner and group admin as every permission. Works in a PIN session and offline. Only your own rooms. Done writes the room's status without needing `room.status` (the attendant has it anyway).
- Checklists are edited with `housekeeping.assign` (supervisor and GM), in Housekeeping settings, with a connection and a personal sign-in (like room credits).
- Behind the `housekeeping` switch.

### Audit events
- On the room, so they show in its History: `room.cleaning_started` (with `guestMayBeIn` when confirmed), `room.cleaning_done` (minutes taken, checklist ticked of total), `room.do_not_disturb`; each with the attendant, device, the device's time and the sync time when it came from the outbox. Done also writes `room.status_changed` (source `attendant`) through the status service.
- `room_type.checklist_changed` (before/after items, kind).

### Leakage exceptions
- None in this brick. Brick 9 reads `room.cleaning_done` for quick turns.

### Offline behaviour
- Start, Done and DND are on the outbox allow-list (decision 0009): each is a command with a UUID v7 key, the person and the device's time, sent in order by the person who made it. The screen changes at once (the same ordering rules run on the phone) and the room shows "Saved on this device".
- The server applies each command once; a resend returns the first answer. A command the server refuses (the room was moved to Peter while offline) stays for a person to read; it's never dropped.
- A Done older than a later status change on the server (the desk marked it dirty after) is recorded but doesn't overwrite it, as for every offline mark; the attendant reads why.
- My rooms is kept on the phone (cleared on lock, with every person's data, decision 0029). Offline PIN sign-in is not built yet: after a lock, signing in needs a connection.
- Checklist editing needs a connection.

### Business date
- The shift is the business date. A Done synced after night audit still applies to its own assignment and shift; the room status follows the device's time.

### Tax lines / foreign currency / availability locking
- Not relevant: cleaning doesn't change what is sellable.

### Concurrency
- Start, Done and DND take `hk-assign:<propertyId>:<shift>` after holding the hotel, like assigning; assigning only moves `pending` rows, so a started room can't be moved. Done then locks the room row through the status service (lock step 3).

### Empty, error and edge cases
- No rooms: "No rooms for you today at Kora Victoria Island. Your supervisor assigns them on the board."
- All hotels selected (a personal sign-in): pick a hotel.
- A due-out room: Start asks first; the guest leaving doesn't reorder the list until it's reloaded.
- An out-of-order room in her list: shown with "Out of order", still workable.
- A room unassigned or moved while she has it open: the server refuses Start with whose room it is now.
- Idle 5 minutes on the housekeeping phone: the lock screen, "Blessing was signed out. Tap your name to sign in." The outbox stays on the phone and sends when she signs in again.

## Out of scope (later bricks or post-go-live)
Inspections and `reclean` notes (brick 4), the sync queue screen (5), notifications to Grace (6), Report a fault and work orders (7), room checks (8), minibar (10), lost and found (11), offline PIN sign-in. Post-go-live temptations: reordering her own list, arrival times (ETA) on the rush tag, guest notes and preferences on the room, photos per checklist item, a VIP switch on the guest profile (seeded only for now), checklist items per room rather than per type, shift timesheets, a "Switch person" sheet beyond the menu's Lock.
