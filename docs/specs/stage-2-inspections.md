# Inspections

- **Status:** built (Stage 2 brick 4)
- **Stage:** 2
- **Module:** Housekeeping & Maintenance
- **Walkthroughs:** `room-attendant-shift.md` (steps 9–10, "Inspection fails twice"), `front-desk-morning.md` (step 10a)
- **Screens:** #12 `HKInspect` (the inspection), the room status board (#12 `HKBoard`: tiles, Attendants on shift), My rooms (#12 `HKAttendant`, `HKRoom`: a room sent back)
- **Decisions:** plan ⚑ 10 in [stage-2-plan.md](stage-2-plan.md) (supervisor and GM inspect); decision 0009 (outbox); builds on [stage-2-assign-rooms.md](stage-2-assign-rooms.md) and [stage-2-attendant-rooms.md](stage-2-attendant-rooms.md)

## Problem
Blessing's Done makes a room `clean`, but the desk only offers it first once it is `inspected`, and today that takes Grace walking to the desk. A room that isn't right goes back to Blessing by word of mouth, and nobody sees who keeps getting rooms sent back.

## Persona and job
Grace Akpan (housekeeping supervisor) on her shared phone, walking floors 4 and 5 between 10:50 and 11:10. Tunde Bello (GM) can inspect too. Blessing reads a room sent back on My rooms; Chiamaka at the desk sees inspected rooms first.

## Success looks like
- Pass is two taps from the list (open the room, Pass), and the desk sees "Inspected" within 5 seconds.
- A failed room is at the top of Blessing's list with what was wrong, before Grace reaches the next room.
- Works through a power cut like Start and Done.

## User flow
1. **Inspections** (menu, the supervisor's Home, or **Inspect** on a done room's card on the board) at `/inspections`: **To inspect · 3**, rooms the attendants marked done this shift, an arrival today first (Rush), then by when they were done: "502 · Cleaned by Blessing U. · 07:38 · arrival today". Below, **Sent back** (with how many times) and **Inspected**.
2. Tap a room (`?room=`): "Inspect 502", "Cleaned by Blessing Udo · 07:38 · arrival today", "1 of 3". The room type's checklist for that kind of clean, each item **Pass** (default) or **Fail**, and an optional **Note for Blessing**.
3. The button at the bottom says what happens: **Pass · 502 inspected** with nothing failed, or **Send back to Blessing · 2 items** ("She gets it at the top of her list. 502 goes back to dirty."). The next room to inspect opens; after the last, the list.
4. Blessing's My rooms: 404 on top, "Sent back · Hair in shower drain. Bath mat missing.", with the failed items and note on the room page. **Start again** takes it back to in progress; Done sends it to inspection again.
5. The board: tiles read "Inspected · Blessing U." or "Sent back · Blessing U."; **Attendants on shift** shows "2 sent back" beside an attendant with failures this shift.

## Acceptance criteria

### Main path
- `housekeeping.inspections { propertyId }`: the hotel's assignments this shift that are done, inspected, sent back (`reclean`) or restarted after a fail, with room, type, attendant, done time, arrival today, the checklist for its kind of clean, fails and the last result. No guest names. Bounded by the hotel's rooms (not paginated, like the board).
- `housekeeping.inspect { idempotencyKey, propertyId, assignmentId, result, occurredAt, failedItems?, note? }`:
  - `pass`: assignment `done → inspected`, the room `→ inspected` through the Stage 1 status service (source `inspection`). Already inspected: `unchanged`.
  - `fail`: needs at least one failed item or a note. Assignment `done → reclean`, its fail count + 1, the items and note kept on it; the room `→ dirty` through the status service. Already sent back: `unchanged`.
  - Anything else in plain words: "502 isn't done yet." / "502 is already inspected."
- The status service's rule holds: a result older than a later change to the room (by device time) is recorded but doesn't overwrite it (outcome `superseded`, with the reason); the assignment still moves.
- Assignment statuses (DOMAIN): `pending → in_progress → done → inspected`; fail `done → reclean`; Start `reclean → in_progress`. Done from `reclean` is allowed as from `pending` (the phone and the server use one rule, `progressChange` in `@vento/shared`, tested for every status × step).
- My rooms order: in progress; **sent back** (`reclean`); vacant to turn; guest still in; stayovers; clean already; DND; done.

### Organization isolation
- Assignments and rooms come from the caller's organization only; another group's ids answer "not found". Idempotency keys are looked up within the organization.

### Property scoping
- The hotel must be within the caller's access (a PIN session: the device's hotel), and the assignment at that hotel.

### Permissions, limits and approvals
- New permission `housekeeping.inspect` ("Inspect cleaned rooms: pass or send back"): housekeeping supervisor and GM (⚑ 10), owner and group admin as every permission. Works in a PIN session and offline. Writes the room's status without needing `room.status`.
- Nobody inspects a room they cleaned themselves: "You cleaned 502. Another supervisor or the GM inspects it."
- Behind the `housekeeping` switch.

### Audit events
- On the room: `room.inspection_passed` and `room.inspection_failed` (failed items, note, the attendant, fail count, the device's time and the sync time from the outbox). Each also writes `room.status_changed` (source `inspection`) through the status service.

### Leakage exceptions
- None. The fail count per attendant is on the board; brick 9's owner report can read the events later.

### Offline behaviour
- Pass and fail are on the outbox allow-list (decision 0009): a command with a UUID v7 key, the person and the device's time, sent in order by the person who made it. The list shows the result at once with "Saved on this device". The inspections list is kept on the phone (cleared on lock).
- A resend returns the first answer. A refused one stays for the supervisor to read and dismiss.
- A result made before the attendant's latest Done (the room was sent back and cleaned again meanwhile) is recorded but not applied: "502 was cleaned again at 11:40, after your inspection. Inspect it again." A second send-back by someone else says "502 was already sent back. Your notes weren't added." Both stay on the phone to read, on the list and on the inspection.
- The receipts share `assignment_commands` with Start, Done and DND (steps `pass` and `fail`), under the same per-key lock.

### Business date
- The shift is the business date. A result synced after night audit still applies to its own assignment.

### Concurrency
- One transaction: the per-key lock, the hotel (share), `hk-assign:<propertyId>:<shift>` (as assigning, Start and Done), the assignment row (update), then the room row through the status service (lock step 3). An inspection can't cross a Start or a reassign.

### Tax lines / foreign currency / availability locking
- Not relevant: housekeeping status doesn't change what is sellable. Check-in and arrivals already offer inspected rooms first.

### Empty, error and edge cases
- Nothing to inspect: "No rooms waiting for inspection at Kora Victoria Island. Rooms show here when an attendant taps Done."
- All hotels selected: pick a hotel.
- A room the caller cleaned: shown without Pass or Send back, with the reason.
- A room already inspected by someone else when the queued result reaches the server: `unchanged` for a pass; a fail is refused in words ("502 is already inspected.").

## Out of scope (later bricks or post-go-live)
A notification to the attendant when a room is sent back (brick 6), the sync queue screen (5), Report a fault from the inspection (7). Post-go-live temptations: a photo per failed item (the design's **Add photo**), a note per item, inspecting rooms not cleaned this shift, re-opening an inspected room, supervisor scorecards and inspection scores, a "pass with notes" result, auto-assigning reclean rooms to another attendant.
