# Assign rooms

- **Status:** built (Stage 2 brick 2)
- **Stage:** 2
- **Module:** Housekeeping & Maintenance
- **Walkthroughs:** `room-attendant-shift.md` (setting, steps 2–3, 13)
- **Screens:** Housekeeping board (#12 `HKBoard`: selection bar "Assign to", attendant names on tiles, Unassigned chip, "Attendants on shift" panel); Housekeeping settings (pattern: room credits)
- **Decisions:** plan ⚑ 10 in [stage-2-plan.md](stage-2-plan.md); builds on [stage-2-room-status-board.md](stage-2-room-status-board.md)

## Problem
Every morning the supervisor writes room lists on paper and reads them out. Nobody else can see who has which room, and the workload is guessed. Grace needs to give each attendant their rooms for the shift on the board she already uses, by floor, and see the load per person in room credits.

## Persona and job
Grace Akpan (housekeeping supervisor) at 06:45 on the housekeeping office PC or her phone, once a shift plus changes during the day. Tunde Bello (GM) can do the same. Everyone who reads the board sees the names.

## Success looks like
- A floor of 14 rooms given to one attendant in four taps: Select rooms, tap the floor's rooms (or a chip and Select all shown), pick the attendant, Assign.
- Every tile says whose room it is; Unassigned shows what is left.
- The panel answers "who has how much?" in rooms and credits.

## User flow
1. On **Housekeeping**, **Select rooms**, then tap tiles (or **Select all shown** after a chip such as Dirty or Unassigned).
2. The selection bar adds **Assign to** (a list of the hotel's attendants with their rooms and credits today, and **Nobody (unassign)**) and **Assign N rooms**. Toast: "8 rooms assigned to Blessing Udo" with Undo (each room back to whoever had it). Rooms already that attendant's are left out of the count; rooms someone has started are left out up front ("601 already started: left as they are.").
3. An assigned room's tile shows the attendant's short name ("Blessing U.", read as "Attendant Blessing U."); its status who-and-when stays on the room card, which also says "Blessing Udo · not started". Unassigned tiles keep the who-and-when. A chip **Unassigned** counts the active rooms with nobody today (out of order rooms are left out).
4. **Attendants on shift** beside the board (below it on phones): each attendant at the hotel with rooms, credits, floors and "0 of 8 done" today, people with rooms first, then "No rooms yet". Tapping one filters the board to their rooms (`?attendant=`).
5. **Settings › Housekeeping**: room credits per room type (0.5–5, steps of 0.5), saved per row.

## Acceptance criteria

### Main path
- An **assignment** is one room for one attendant on one shift: the hotel's business date when assigned (no rosters yet). One per room per shift (unique). Status `pending` when made; brick 3 moves it to `in_progress → done`, brick 4 to `inspected` or `reclean`.
- `housekeeping.assign { propertyId, roomIds (1–500), attendantId | null }`: assigns the rooms to the attendant (making or moving pending assignments) or, with null, removes their pending assignments. Rooms already the attendant's are left alone (no event). In one transaction, serialised per hotel and shift.
- An assignment stores the room type's credits at the time it was made, so a later settings change doesn't rewrite today's load. Credits default to 1.0 per type; seed: Standard Queen 1.0, Deluxe King 1.0, Executive King 1.5, Junior Suite 2.0.
- Attendants are the hotel's members with the role room attendant or housekeeping supervisor (supervisors clean too).
- A room whose assignment has started (in progress, done, inspected, reclean) can't be moved or unassigned: "502 is already being cleaned by Blessing U. Leave it out and try again." Nothing is saved.
- The board read (`housekeeping.board`) adds each room's assignment (attendant, status, credits), the attendants list with totals, the room's credits and `can.assign`.

### Organization isolation
- Rooms, attendants and room types come from the caller's organization only; another group's ids answer "not found".

### Property scoping
- The hotel must be within the caller's access; the attendant must have access to that hotel ("Peter Eko doesn't work at Kora Ikeja GRA."); rooms must belong to it.

### Permissions, limits and approvals
- New permission `housekeeping.assign` ("Assign rooms to attendants and set room credits"): housekeeping supervisor and GM by default (⚑ 10), owner and group admin as every permission. Assigning and room credits are behind the `housekeeping` switch. Assigning works in a PIN session on a shared device; room credits, like every setting, need a personal sign-in (Settings isn't shown in a PIN session). No limits or approvals.

### Audit events
- `room.assigned` per room changed (before: the previous attendant or none; after: attendant, credits, shift) and `room.unassigned` per room taken off, on the room, so they show in its History ("Nobody → Blessing Udo · 25 Nov shift").
- `room_type.credits_changed` (before/after credits).

### Leakage exceptions
- Not relevant.

### Offline behaviour
- Assigning and room credits need a connection: the Assign button is disabled offline with "Assigning needs a connection." The board keeps showing the last loaded names.

### Business date
- The shift is the business date. After night audit the board starts empty of assignments; yesterday's stay in the history and the database.

### Tax lines / foreign currency / availability locking
- Not relevant: assignment doesn't change what is sellable.

### Concurrency
- Assigning takes an advisory lock per hotel and business date; brick 3's Start must take the same lock (and writes here only touch pending rows). Undo runs against the business date at the time it's pressed: if night audit rolls the date inside the 8-second window, Undo assigns for the new shift (accepted edge).

### Empty, error and edge cases
- No attendants at the hotel: Assign to says "No room attendants at Kora Victoria Island yet. Add one in Members and roles." Panel says the same.
- An attendant removed from the hotel keeps today's assignments on the board (named) but can't be picked.
- An archived room drops off the board; its assignments stay in history and block hard delete of the room.

## Out of scope (later bricks or post-go-live)
The attendant's app and Start/Done (brick 3), inspections and `reclean` (4), the sync queue (5), notifications (6), work orders (7), discrepancies (8). Post-go-live temptations: Auto-assign by floor, Print room sheets, rosters and "on break", credit targets per attendant, carrying a shift over to the next day.
