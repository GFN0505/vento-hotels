# Quick turns and notes on exceptions

- **Status:** built (Stage 2 brick 9; migration 0037)
- **Stage:** 2
- **Module:** Executive analytics (owner's daily report, Leakage) with Front desk and Housekeeping events
- **Walkthroughs:** `owner-morning.md` steps 3–4
- **Screens:** #20 Leakage (`Leakage`, `LeakageMobile`, `LeakageDark`): the Quick turns line, the exception detail with "Your note", **Ask {GM}** and **Mark reviewed**
- **Decisions:** plan ⚑ 11 (approved 1 Dec 2026) in [stage-2-plan.md](stage-2-plan.md); builds on [stage-1-owner-report.md](stage-1-owner-report.md) and [stage-2-attendant-rooms.md](stage-2-attendant-rooms.md) (Done)

## Problem
A room sold for a few hours and checked out, or a vacant ready room quietly slept in and re-made, is where room revenue leaks in Nigerian hotels. The owner's report doesn't show either yet, and when the owner wants to ask about an exception she has to phone the GM.

## Persona and job
Adaeze (owner) reads the report at 07:00, taps a quick turn, sees the facts, and asks Tunde (GM) about it in one line. Tunde reads the note, answers, and the owner marks it reviewed.

## Success looks like
- Every quick turn on a live hotel's business date appears in the owner's report and on Leakage, with the room, who, times and what was charged.
- From any exception: add a note, ask the GM, mark reviewed, in two taps on a phone.

## Rules
1. **Threshold (⚑ 11):** a stay checked out within **4 hours** of its check-in is a quick turn. The hours are set per group (`quickTurnHours`, 1–12, default 4), edited in an existing group-level settings page by people who manage group settings; the change is audited. *As built:* "within" includes the hour itself (out after exactly 4 h 00 min is one; 4 h 01 min isn't). Stored in `group_settings` (absent row: the default). Edited on **Settings › Hotels** with All hotels, in a "Quick turns · whole group" card, by `setup.manage`; `group_settings.changed` with before and after.
2. **Short stay** (`cause: 'short_stay'`): written on the check-out's audit event (`stay.checked_out`, `exception: 'quick_turn'`, `liveProperty: true`) with check-in and check-out times, the duration, room, guest, room charges on the stay and any refund. Day-use stays sold as day use (if the reservation is marked so) are not quick turns. *As built:* the fields are `cause`, `checkedInAt`, `checkedOutAt`, `stayedSeconds`, `stayed`, `checkedInByName`, `roomCharges` (room-night charges on the stay's own folios after reversals, gross with tax lines), `roomChargesNet`, `nightsCharged`, `refunded`, `thresholdHours` and `words`. The line names who checked the guest in and opens the reservation. No reservation can be marked day use yet, so nothing is left out for it; when day use arrives, `shortStayFacts` skips it.
3. **Re-made with no check-out** (`cause: 'remade'`): when a room is cleaned (the attendant's Done, or any clean through the status service) while it is vacant, and since it was last inspected (or clean) there has been no check-out, no stay in it and no out of order or work order, write a `room.quick_turn` audit event with `exception: 'quick_turn'`, the room, who cleaned it, when it was last inspected and by whom. A room dirtied by a supervisor for dust or after a maintenance job isn't one: the status change carries why, and only an unexplained dirty counts. *The signal, as built* (`apps/api/src/exceptions/quick-turn.ts`, called from `setInTx` in the room status service): a `clean` that is applied (not superseded), at a live hotel, to a room with no checked-in stay. Its **last ready point** is the room's own status and who-and-when if it shows clean or inspected now, else the latest applied `room.status_changed` to clean or inspected before this one. No ready point (a room never ready since setup): nothing. Since the ready point, any of these explains the clean: a stay in the room checked in or out (or in house); a `dirty` whose `source` is `check_out`, `room_move`, `check_in_reversed`, `stayover`, `back_in_service`, `board` (the supervisor's re-clean on the housekeeping board, e.g. dust) or `undo`; a `room_out_of_order` period made or changed, or a work order reported on the room (maintenance). Anything else writes `room.quick_turn` (`number`, `cleanedAt`, `readySince`, `readyStatus`, `readyByName`, `words`, `liveProperty: true`): a clean straight from clean or inspected, or after a dirty set at the desk (`chart`, `day_list`) with no stay. The line names who cleaned it and opens the housekeeping board (there is no room page).
4. Quick turns are **for information**: shown with the charged amount, not counted as a reduction in any naira total of losses ("Quick turns · revenue, not a reduction" in the design).
5. **Copy states facts only** (no "suspicious"): "Room 304 checked out 2 h 50 min after check-in. Charged ₦120,000.00 (full night), taxes included. No refund." (prices are all-in by default, so the amount is the room nights with their tax lines; "Refunded ₦…" when there was one; "2 nights" for more) and "Room 412 cleaned at 10:20 by Blessing Okon. It showed vacant and inspected since 24 Nov 16:05 (Grace) with no check-out." The summary line reads "1 quick turn (Room 304, Chiamaka)".
6. The line opens the stay's audit trail (short stay) or the room (re-made), as other lines do.

## Notes and Mark reviewed (any exception)
- New table for exception follow-up, keyed by organization, hotel and the exception's stable id (the audit event id; for derived lines such as unmatched payments, their existing stable id). Notes are append-only (2–500 characters, author, optional addressee, time). Reviewed is a state with who and when; **Reopen** clears it (audited).
- **Ask {GM}**: sends the note to the hotel's GM (the member with the GM role at that hotel; if none, the button reads **Add note**). The toast reads "Note sent to Tunde Bello". The exception then shows "Asked Tunde · 07:01" until it is reviewed, then "Reviewed by Adaeze · 07:20".
- The GM can reply with a note from the same panel; the owner (or anyone with the permission) marks it reviewed.
- Permission `exception.review` (owner, GM for own hotels, finance) for notes, Ask and Mark reviewed; reading stays on the existing report permission. Staff named on an exception never see it or its notes and are never notified.
- Audit events `exception.note_added`, `exception.reviewed`, `exception.reopened`. Writes are idempotent on a client key.
- Bell alert to the GM: comes when brick 6 (notifications, PR #65) merges; until then the GM sees it on Leakage. The merge adds one `notifyInEvent` for `exception.note_added` (a TODO marks the spot in `exceptions/follow-up.ts`; the event carries `askedMemberId`).

*As built:* tables `exception_follow_ups` (one per exception, keyed by organization, hotel and exception id, with the report's business date and reviewed at/by), `exception_notes` (append-only by trigger) and `exception_commands` (the device's key per write; a resend answers with the follow-up as it is, a key reused for another write is refused). A note, Ask, Mark reviewed or Reopen first checks the exception is listed on that hotel's report for that date. The report carries `followUps`, one row per exception with any: reviewed ("Reviewed by Adaeze · 07:20"); else the last note sent to the GM ("Asked Tunde · 07:01", staying until reviewed, replies counted as "· 2 notes"); else the last note ("Note by Kunle · 08:10"). Reopen brings back the asked line. The GM is the `general_manager` with access to the hotel (first by name). "Staff named on an exception" means people without `leakage.view`; a GM named as approver can still read it. Procedures: `exceptions.followUp`, `exceptions.addNote`, `exceptions.markReviewed`, `exceptions.reopen`, `groupSettings.get`, `groupSettings.set`.
- **Panel (as built):** a notes button at the end of each line opens a side sheet titled with the type: the line's facts and amount with a link to the reservation or the housekeeping board, the notes ("Adaeze Okafor to Tunde · 07:01"), then **Your note** (2–500 characters, "Write a few words.") with **Ask Tunde** and **Add note**, and **Mark reviewed**, or "Reviewed by … · time" with **Reopen**. Toasts: "Note sent to Tunde Bello", "Note added", "Marked reviewed", "Reopened". People without `exception.review` see the notes only. The summary line lists the rooms and first names: "1 quick turn (Room 304, Chiamaka)"; the email lists "Quick turns (1) · revenue, not a reduction".

## States
Loading, empty notes, error with retry, offline (notes and review need a connection: buttons disabled with "Needs a connection"), dark mode, 375px.

## Out of scope
Carrying unreviewed exceptions into later reports ("Open since 25 Nov · Asked Tunde"), the 30-day trends and by-staff tables, WhatsApp delivery of notes, resolving with categories.

## Tests
- Service: short stay at 3 h 59 m is a quick turn, 4 h 01 m isn't; threshold change applies; re-made rule positive and the dust/maintenance negatives; quick turn in the report and summary line; not counted in loss totals; notes, ask, reviewed, reopen with audit events; cross-organization and cross-property isolation; a front desk member is refused.
- e2e (desktop and phone): on the demo seed, Leakage shows the quick turn, the owner asks Tunde, sees "Asked Tunde", marks it reviewed.
- *As built:* `apps/api/src/exceptions/quick-turns.test.ts` (real Postgres), `packages/shared/src/exceptions.test.ts` (words), `apps/api/src/seed/demo.test.ts` (Room 304) and `apps/web/e2e/quick-turns.spec.ts`.

## Demo seed
Kora Victoria Island, last closed day (D − 1): Chiamaka sells Room 304 (Standard Queen, BAR ₦120,000.00 all-in) to Mr Obinna Nwosu at 11:38, checks him in at 11:40, takes ₦120,000.00 by POS on Desk 1 (her morning shift, counted with it) and checks him out at 14:30: "Room 304 checked out 2 h 50 min after check-in. Charged ₦120,000.00 (full night), taxes included. No refund." No new people.
