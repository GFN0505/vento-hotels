# Room status board

- **Status:** built (Stage 2 brick 1)
- **Stage:** 2
- **Module:** Housekeeping & Maintenance
- **Walkthroughs:** `room-attendant-shift.md` (setting, step 10, targets), `night-audit.md` (step 5, the roll)
- **Screens:** Housekeeping board (#12 `HKBoard`, `HKBoardBefore`, `HKBoardAfter`)
- **Decisions:** 0009 (offline outbox), 0021 (feature switches); plan ⚑ 4 and ⚑ 5 in [stage-2-plan.md](stage-2-plan.md)

## Problem
The desk and housekeeping phone each other all morning: "Is 502 ready? Who's still in 504?" The tape chart shows a room's status, but one row at a time between bars of nights. A supervisor needs every room of the hotel on one screen, floor by floor, to see what needs cleaning first and to set many rooms at once.

## Persona and job
Grace Akpan (housekeeping supervisor) on her phone or the housekeeping office PC, several times a shift. Chiamaka Eze (front desk) glances at it before an early arrival. Tunde Bello (GM) checks it on his rounds.

## Success looks like
- Every room of the hotel and its state readable in one screen on a PC, and by scrolling on a 375px phone.
- "Which arrivals' rooms are still dirty?" answered in one tap (Rush).
- Twelve dirty rooms marked clean in four taps (filter, Select, Select all shown, Mark clean).
- A change made anywhere shows on the board within 5 seconds.

## User flow
1. **Housekeeping** in the menu (Operations). The board opens on the selected hotel: "25 Nov 2026 · 124 rooms on floors 3–12 · 8 arrivals today".
2. Chips with counts filter it: All, Dirty, Clean (not inspected), Inspected, Arrival today, Rush (arrival today, room dirty), Due out, Out of order. One chip at a time; the choice stays in the URL (`?show=rush`).
3. Each floor is a card ("Floor 5 · 9 ready · 3 dirty") holding a grid of room tiles, coloured by status (emerald clean/inspected, amber dirty, rose out of order), with the room's front office state (Vacant, Stayover, Due out, Vacant · arrival, Out of order, back 27 Nov), a RUSH tag, and who set the status and when ("Grace A. · 06:52"). A change waiting on this device reads "Saved on this device".
4. Tapping a tile opens the room: status, type, front office line, out-of-order reason, who and when, **Mark clean** or **Mark dirty** (one tap, Undo), and **History** (the room's audit trail).
5. **Select** turns tiles into checkboxes. The selection bar shows "4 rooms selected · 602 · 605 · 608 · 610" with **Select all shown**, **Mark N clean**, **Mark N dirty** and **Clear**. Mark clean applies to the selected rooms that are dirty; Mark dirty to those that aren't (an inspected room is never downgraded to clean).

## Acceptance criteria

### Main path
- Given Kora Victoria Island on 25 Nov 2026, when Grace opens Housekeeping, then every active room appears under its floor in number order, with its housekeeping status, front office state, due-outs and arrivals.
- Front office state is derived, never stored: **Stayover** (checked in, leaving after the business date), **Due out** (checked in, leaving on the business date), **Vacant · arrival** (a confirmed stay assigned to the room arriving on the business date), **Vacant** otherwise. A room out of order tonight shows **Out of order** with its back-in-service date, whatever its housekeeping status.
- Marks go through Stage 1's status service (`rooms.setStatus`, source `board`), one command per room: nothing new is stored. Each mark is one `room.status_changed` audit event.
- The board refetches every 5 seconds while open and on focus, and at once after a mark.
- **Night audit (⚑ 4):** the roll sets every room occupied tonight (a checked-in stay with arrival ≤ D < departure) to `dirty`, as one `room.status_changed` per room (source `stayover`, `via: night_audit_job`). Rooms already dirty are left alone. The seed's closed last night does the same, without overriding the desk's later changes that morning.
- **Out of service (⚑ 5):** there is no out-of-service status. Removed from the shared status list and DOMAIN; the database enum keeps the unused value (Postgres can't drop one safely).

### Organization isolation
- The board reads only the caller's organization (from the session); a guessed hotel id from another group answers "hotel not found".

### Property scoping
- A member limited to Kora Ikeja GRA can't read Victoria Island's board (not found). It is a hotel page: with All hotels it shows "Room status is per hotel. Pick a hotel."

### Permissions, limits and approvals
- Read: `TAPE_CHART_READERS` (reservation readers, `room.status`, `room.out_of_order`). Mark: `room.status`, as in Stage 1. Behind the `housekeeping` switch; marking also needs `front_desk`, as Stage 1's service does. No limits or approvals.

### Audit events
- `room.status_changed` per room per mark (source `board`) and per stayover at the roll (source `stayover`). Shown in the room's History as "Dirty · stayover, at night audit".

### Leakage exceptions
- Not relevant (discrepancies are brick 8).

### Offline behaviour
- The board shows the last loaded rooms with the offline banner. Mark clean / dirty, single or bulk, queue in the outbox (one command per room) and show "Saved on this device"; they sync in order, the later device time wins. History needs a connection.

### Business date
- Due out, arrival and out of order are read on the hotel's business date, not the wall clock.

### Tax lines
- Not relevant.

### Foreign currency
- Not relevant.

### Availability locking
- Not relevant: housekeeping status doesn't change what is sellable. Out of order stays with its own dialogs on the tape chart.

### Empty, error and edge cases
- No rooms: "No rooms at Kora Abuja yet. Rooms are set up in Rates & channels." A chip with no rooms: "No rooms are dirty at Kora Victoria Island right now." with **Show all**. Load failure: the message and **Try again**. A superseded mark (a later change on the server) says so in the toast and keeps the later status. An archived room disappears at the next refresh.

## Out of scope (later bricks or post-go-live)
Assigning rooms and credits (brick 2), In progress and attendant names on tiles (bricks 2–3), inspections as a flow (brick 4), the sync queue screen (brick 5), notifications (brick 6), work orders and the wrench (brick 7), discrepancies and the side panel (brick 8), Print room sheets, DND, any settings. Post-go-live ideas are listed in the pull request.
