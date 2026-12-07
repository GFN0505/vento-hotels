# Housekeeping homes (supervisor, attendant, maintenance, discrepancies for the GM)

- **Status:** built (Stage 2 brick 13, 7 Dec 2026)
- **Stage:** 2, plan row 13 in [stage-2-plan.md](stage-2-plan.md). Step 2 of the build order in [research/role-homes.md](../research/role-homes.md) §6, on the Home shell and the summary pattern from [stage-1-home-figures.md](stage-1-home-figures.md).
- **Module:** Executive Analytics (Home), reading Housekeeping & Maintenance (bricks 1–12).
- **Walkthroughs:** `room-attendant-shift.md` (opens on Next room), `owner-morning.md` (a hotel's Home as its GM sees it).
- **Screens:** Home's existing tiles, attention list and quick actions. The supervisor's grid is a small form of the room status board's tile colours (#12 `HKBoard`). Nothing new is designed.
- **Decisions:** none new. Kept as small as possible (owner, 7 Dec 2026): no new endpoint, table, migration, permission, setting or seed data.

## Problem
The supervisor, attendant and maintenance Homes still showed placeholder tiles ("Arrives with …") although bricks 1–12 hold every figure. The GM couldn't see open room discrepancies (sleepers, skippers) or urgent work orders without opening Leakage or the maintenance board.

## How it's built
Each Home reads what its screen already reads, through the same queries (shared, so nothing is fetched twice) and refreshed as often as that screen refreshes them (the board and the maintenance board every 5 seconds, My rooms every 30), and works out its tiles in the browser (`apps/web/src/components/home/floor-model.ts`, `floor-queries.ts`, `floor-gates.ts`, unit-tested). The only server change is `home.hotel` gaining two counts.

| Role | Reads | Figures (each opens its screen) | Needs attention |
|---|---|---|---|
| Housekeeping supervisor (Grace Akpan) | `housekeeping.board`; `roomChecks.discrepancies` only with *View leakage* or *Resolve a room discrepancy* | **Rooms for today's arrivals** (n, "12 ready · 4 not ready", a progress line; as the board's *Arrival today* chip counts them: a vacant room with an arrival today; ready = clean or inspected and not out of order) → board `?show=arrival`; **Dirty rooms** ("35 not assigned") → `?show=dirty`; **Inspections due** (rooms done, waiting for inspection; with *Inspect*) → Inspections; **Out of order** tonight → `?show=out_of_order`; **Discrepancies open** (every open one counts, as Leakage lists them: two on one room are two; the rooms are named once; only with *View leakage* or *Resolve a room discrepancy*, which supervisors don't have by default). Under them **Rooms by floor**: one small tile per room coloured as on the board (amber dirty, emerald clean, a check for inspected, rose out of order), a violet dot for an arrival today, each floor a link to the board at that floor; and **Attendants on shift**, each with "0 of 8 rooms" and a progress line, opening the board on that attendant | "4 arrival rooms not ready · Rooms 304, 406, 502, 504" (Show), "35 dirty rooms not assigned" (Assign), open discrepancies (Resolve) |
| Room attendant (Blessing Udo) | `housekeeping.myRooms` with her Start, Done and DND still in the outbox laid over it (`withQueued`, as My rooms) | A **ring** (rooms done of assigned, a small SVG) and the **Next room** card: the room My rooms would put first, its kind of clean, **Arrival waiting** (rose) or **Re-clean** (amber), and **Open room 502** (48px) which opens it in My rooms (Start is there). **After that**: the rest of her rooms in order, each a 48px row. "2 changes waiting to sync" opens the Sync queue | Rush and re-clean rooms are the Next room by My rooms' own order |
| Maintenance (Sani Bello) | `workOrders.board`; `powerLog.get` with *See the power and diesel log* | **Urgent work orders** ("Oldest open 2 h 7 min", counting on with the clock), **Open work orders**, **Rooms out of order** (tonight, from work orders), **Done today**; **Diesel**: tank % from the latest dip, "About 23 days left · 590 L used 7 Dec (835 L a day before)" (the last logged day against the average of the days logged before it in Assets & power's 7), and "₦27,397.06 per occupied room this month · target ₦11,000.00" in amber above the target, opening Assets & power ("No readings yet" before the first). Under them **Urgent, oldest first** (up to 5): number, title, "Room 702 · guest in" or the place, "Open 2 h 7 min" | "1 urgent work order on rooms in use · Room 702 (guest in)" |
| GM, owner and group admin on one hotel (Tunde Bello) | `home.hotel` | adds **Discrepancies open** (→ Leakage) and **Urgent work orders** (→ Maintenance) | "1 room discrepancy open" (Resolve), "1 urgent work order" (Open) |

`home.hotel` gains `discrepanciesOpen` (open room discrepancies as Leakage lists them; null without the housekeeping and front desk modules and *View leakage* or *Resolve a room discrepancy*) and `urgentWorkOrders` (urgent work orders not resolved, as the maintenance board counts them; null without the housekeeping module and *Work the maintenance board*), in `apps/api/src/home/open-work.ts`: count-only reads on the (organization, property, status) indexes, the same numbers as Leakage and the board, scoped as every `home.hotel` read (organization from the session, hotel within access, else NOT_FOUND).

Role sets the Home; permissions set what's on it: each Home appears only when the person can read its screen (the board: a tape chart reader; My rooms: *Work my rooms*; the maintenance board: *Work the maintenance board*), otherwise the role's placeholder tiles in `role-focus.ts` stay, only as that fallback. A supervisor doesn't read discrepancies by default, so Grace's Home has no discrepancy tile until the owner gives her the Leakage read.

On the housekeeping phone a room attendant now opens on Home with the Next room card (no longer straight on My rooms).

## States
- **Loading:** the tiles keep their shape with a pulse while the role's Home loads (lazy-loaded with Home).
- **Error:** "We couldn't load today's figures." (attendant: "We couldn't load your rooms.") with Try again; the rest of Home works.
- **Attendant with no rooms:** "No rooms assigned yet. Your supervisor assigns them at the start of the shift." All done: "All 8 rooms done." with **End shift in My rooms**.
- **No power log yet:** the diesel tile says "No readings yet" and opens Assets & power.
- **Offline:** the board, the maintenance board, Assets & power and My rooms are kept on the device (counts, room numbers, staff names and work order titles; never guest names), so each Home shows its last copy with "as of" its time. What people type on a work order (title, place, note, who reported it) and a power reading's note could name a guest, so they're dropped from the saved copy; offline, a work order shows its category and area instead. All of it goes on sign-out and on a shared device's PIN lock (only the front desk lists stay, decision 0029), so the next person on the phone can't read it; a PIN sign-in needs a connection, so a fresh one always loads the Home anew. Open discrepancies aren't kept (a sleeper names its guest), so that tile waits for the connection.

## Lean rules
- Phone first for attendant and maintenance: one column, 48px targets, no charts. The ring is a small SVG.
- First-page CSS is at its budget (17 KB): existing tile, badge and status classes only.
- Nothing customisable, no new settings, permissions, endpoints, tables or seed data.

## Acceptance
- **Grace** (housekeeping supervisor, Victoria Island): rooms for today's arrivals ready and not, dirty with how many unassigned, inspections due, out of order, the grid by floor and each attendant's progress; a tile opens the board on its chip. (Discrepancies only with the Leakage read.)
- **Blessing** on her phone: the ring and Next room match My rooms; Open room opens that room in My rooms; offline the Home keeps its copy.
- **Sani** (maintenance): urgent work orders with how long open, open, out of order, done today and the diesel tile matching Assets & power.
- **Tunde** (GM): Discrepancies open and Urgent work orders tiles; the attention list names them.
- `home.hotel`'s new counts: other-hotel and other-group reads refused, null without the permissions or the module (tested); e2e desktop and phone; an accessibility line for each new Home, light and dark.

## Out of scope
Preventive maintenance due (no schedules until Stage 5), workload rebalancing, quick actions like DND or Rush from Home, comparisons against budget, charts, a supervisor's view of discrepancies without the Leakage read, and the world-class pass.
