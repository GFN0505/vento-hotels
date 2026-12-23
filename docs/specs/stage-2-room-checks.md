# Room checks and discrepancies

- **Status:** built (Stage 2 brick 8)
- **Stage:** 2
- **Module:** Housekeeping & Maintenance (the alert lands in Leakage)
- **Walkthroughs:** `room-attendant-shift.md` step 7 and the "room check skipped" / "checked in between" edge cases; `night-audit.md` step 8
- **Screens:** #39 `RoomChecksPhone` (`RCCheck`, `RCAlert`, `RCEmpty`, `RCLoading`, `RCError`, `RCOffline`), `HKRoomCheck`, #20 Leakage (`Leakage*`, `LeakageResolve*`)
- **Decisions:** plan ⚑ 7 (checks offline), ⚑ 8 (the skipper's room), ⚑ 9 (check times, night audit), ⚑ 10 (permissions) in [stage-2-plan.md](stage-2-plan.md), all approved as recommended on 1 Dec 2026; decision 0009 (outbox)

## Problem
A guest pays for one night and stays two (sleeper on the books, skipper in the room), or the desk sells a room "vacant" that a friend of the night clerk slept in. Front office status and what is physically in the room drift apart, and nobody compares them, so the money walks out unseen.

## Persona and job
Blessing (room attendant) walks her floor at set times and taps Occupied or Vacant for each room, without seeing the system status. Tunde (GM) is told of any difference, finds out what happened and resolves it with a reason. Adaeze (owner) reads every discrepancy in the next morning's report. Grace (supervisor) and Tunde see a check that wasn't done.

## Success looks like
- A floor of 20 rooms is checked in under 5 minutes of tapping (one tap per room).
- A difference is on the GM's Leakage screen within a minute of the check reaching the server.
- No false alert when the desk checked a guest in or out between the check time and the sync.
- No open discrepancy survives night audit unseen: the run is held until the GM resolves it.

## Rules
1. **Check times** are per hotel, default 10:00, 16:00 and 22:00 (⚑ 9), edited by the GM in Settings › Housekeeping (at least one, at most six, HH:MM, unique). Times are wall-clock in the hotel's time zone, not business date.
2. **A check** is one floor at one check time on one calendar day. It is *due* from its time until the next check time (or midnight). It is *late* 30 minutes after its time if no one has submitted it. Once the next time starts it is *missed*. Due/late/missed are computed on read; nothing is stored for a missed check.
3. **Who:** `room_check.do` for room attendant and housekeeping supervisor (PIN sessions allowed). `room_discrepancy.resolve` for GM and owner only, and never by the member who submitted that check (⚑ 10).
4. **What's marked:** every room on the floor except rooms out of order. The phone shows no system status ("Knock, look, and mark what you see."). **Which floors:** the phone lists an attendant's floors of her rooms this shift (every floor with rooms assigned for someone who assigns rooms), and she marks every room on them, including rooms not assigned to her; the server accepts a check of any floor at the hotel (each room marked must be on that floor).
5. **Compare on the server at the check time, not at sync** (⚑ 7). Occupied in the system at time *t* = a stay in the room with checked-in at or before *t* and not checked out before *t*. Found occupied and the system says vacant → `skipper`. Found vacant and the system says occupied → `sleeper`. Same → nothing. A stay moved in house is compared in the room it held that night: moves keep the nights before them as room segments (per night, decision 0030), and a moment before the hotel's check-out time belongs to last night, from it on to tonight. **Known limit:** a move is kept per night, not per minute, so a move on the arrival day before any night, or a check between a same-day move and the check-out time, is compared with the room by night (a service test pins this).
6. **The skipper's room** goes to `dirty` at once through the room status service (⚑ 8), if it is still vacant now and not already dirty. The discrepancy stays open either way.
7. **A discrepancy** (`room_discrepancies`) is `open` until a GM or owner resolves it with a reason (3–200 characters). It records the room, type, check time, checked by, the stay (for a sleeper), and the hotel's business date when it was found. Resolved ones show who, when and why.
8. **Owner's report:** a new exception type `room_discrepancy`, listed on the business date it was found, open or resolved (no naira amount).
9. **Night audit:** an open discrepancy is a check that holds Run, with a **Resolve** link to Leakage (⚑ 9).
10. **Offline** (⚑ 7): a submitted check goes through the outbox with a client key and the phone's check time; the server compares at that time. A phone time more than 7 days old or in the future is replaced by the server's time (as work orders). The check's day and time must be one of the hotel's check times and the one whose span (its time to the next, or midnight) holds the moment it is compared at; otherwise it is refused ("Open Room checks again"). Submitting twice is idempotent; a second check of the same floor and slot by someone else is kept and compared too, but a room already open for that day, time and kind isn't opened again (its audit event lists it as `alreadyOpen`).
11. **Audit:** `room_check.submitted` (rooms, marks, differences), `room_discrepancy.created`, `room_discrepancy.resolved` (reason, before/after). Room status changes write their usual event.

## User flow
1. **Attendant phone** (housekeeping, beside My rooms): a **Room checks** entry with a count of due checks. From the check time the phone shows "Room check due · floor 4".
2. Open it: "Room check · floor 4 · 10:00", "7 of 12", the rooms as rows with **Occupied** / **Vacant** toggles (48 px targets). **Submit room check · 5 left** is enabled only when every room is marked.
3. Sent: "Room check sent · 14 rooms · 1 difference" online, or "Saved on this device · sends when you're back online". Blessing's view never says skipper or sleeper.
4. **Supervisor and GM** see late checks on the housekeeping board: "10:00 room check not done · floor 4".
5. **Leakage (#20)**: an **Open room discrepancies** section on top for the selected hotel, each line "Room 406 · shown vacant, found used at 10:00 (attendant: Blessing)" (the member's display name) with **Resolve** → a sheet with the reason. The closed day's list includes `room_discrepancy` lines.

## Out of scope (lean)
- Alerts as notifications (built with brick 6): each discrepancy is `room_discrepancy_found` in the bell of the GM and owner at once (`notifyInEvent` in the check's transaction); a floor's check not sent 30 minutes after its time is `room_check_late` for the housekeeping supervisors and GMs of the hotel, raised by a pg-boss sweep every 5 minutes (`room_checks.late`, `room-checks/late.ts`), once per floor and check time. The Leakage section and the board banner still carry them.
- Photos on a room check, ad-hoc checks requested by front office ("Requested by front office 13:30" in `HKRoomCheck`), checks by any area other than floors, a by-staff discrepancy table and trends.
