# Sync queue

- **Status:** built (Stage 2 brick 5)
- **Stage:** 2 (platform, shell-wide)
- **Module:** Platform (offline)
- **Walkthroughs:** `room-attendant-shift.md` (step 11 power cut, What can go wrong: sync conflict, device revoked), `front-desk-check-in.md` (offline check-in that needs attention)
- **Screens:** #36 `SyncQueue`, `SyncMain`, `SyncM`, `SyncError`, `SyncDiscard`, `SyncEmpty`, `SyncOffline`
- **Decisions:** 0009 (offline-first operations, the outbox), 0029 (sealed check-ins); plan row 5 in [stage-2-plan.md](stage-2-plan.md)

## Problem
Changes made offline wait in the device's outbox. Today each page shows only its own leftovers (the board's room marks, the front desk's check-ins, My rooms' steps) and the offline banner shows a count with nowhere to go. Nobody can see, in one place, what this device still holds, what Vento refused and why, or do anything about it.

## Persona and job
Anyone on a device that queues changes: Chidi on the front desk PC, Blessing and Grace on the housekeeping phone. After a power cut they want to know "did everything go through?" and, if not, what to do.

## Success looks like
- One tap from the top bar or the offline banner shows what's waiting and what needs you.
- Every problem reads as a fact with a next step, never as blame.
- Nothing is lost by accident: discarding asks first, and waiting changes can't be discarded at all.

## User flow
1. The top bar's connection chip ("Online" / "Offline") is a link to **Sync queue** (`/sync`). When the signed-in person has changes on the device it carries a count ("3"); amber when something needs them. The offline banner ends with **See what's waiting**.
2. **Sync queue** header: "This device" (or the shared device's name, "This device · HK-VI-07"), "last synced 17:31", and **Sync now** (disabled offline, with the offline line below explaining why).
3. Two figures: **Waiting to sync** ("send by themselves" / "send when back online") and **Needs you** ("choose what to do" / "nothing to do").
4. **Needs you**: one card per change Vento didn't apply, in the person's order. Title is the change ("502 marked dirty"), the body is Vento's own words, and a line says what kind and when ("Room status · saved 17:41 · Kora Victoria Island"). Badge and actions by what happened:
   - **Changed meanwhile** (the server kept a later change: "502's status changed to clean by Grace Akpan at 17:38 after your change at 17:35. Kept as clean."): **OK** clears it. The body is Vento's reason alone; the "502 marked dirty: " the queue stores in front of it (for pages that show only the message) is dropped under the card's title. Vento already has it in the room's history, so no confirm.
   - **Needs you** (refused: "403 is Peter E.'s room today. Ask your supervisor."): **Retry** sends it again with the same key; **Discard…** asks first. A refused payment has Retry only (below).
   - **Needs you** on a check-in (refused, or not sent before a sign-out): **Open check-in** opens the front desk on that hotel with the arrival's check-in sheet; **Discard…** asks first. A check-in can't be retried: its ID details were deleted from the device when Vento answered (decision 0029).
5. **Waiting to sync · nothing to do**: the person's waiting changes, oldest first: time saved, the change, its kind, "Waiting" (or "Sending" while online).
6. A shared device shows only the signed-in person's changes, plus one line for the rest: "2 more changes saved here by other people. They sync when those people sign in."
7. Empty: "Everything is synced. Nothing is waiting. Changes saved offline show here until Vento has them."
8. Offline: the shell's banner already says so; the page adds "Offline since 17:32. 3 changes saved on this device sync when the connection is back."

## Acceptance criteria
- Works for every command kind generically: kind name from a table with a fallback ("Change"), title from the command's label, body from the stored message. Today: `rooms.setStatus`, `stays.checkIn`, `payments.take`, `housekeeping.progress`; `housekeeping.inspect` reads "Inspection" once #63 lands.
- The outbox keeps why a change needs attention: `kept` (server answered superseded), `refused` (server refused), `unsent` (a sealed check-in dropped at sign-out). Older stored items without it read as `refused`.
- **Retry** puts the change back to waiting in its place and sends; same idempotency key, so the server never applies it twice.
- **Discard** removes the person's own change from the device after a confirm that names what is lost. Check-ins: the ID details are already gone; discard removes the rest. **A payment can't be discarded** (owner's leakage rule; there is no server record of a discard yet): it shows Retry and "Payments stay here until Vento has them, so the money is always accounted for. Retry once the reason is fixed, or show this to your GM."
- Only the signed-in person's changes that need attention can be discarded or cleared with OK; waiting ones always send. The front desk, board and tape chart lists of changes that need a look show only the signed-in person's too.
- The front desk's "Check-ins that need a look" offers **Open check-in** and **Discard…** with the same confirm.
- Phones: 375px, no sideways scroll, 48px touch targets; light and dark.

## Out of scope (post-go-live unless asked)
- **Apply details** (send the typed registration as a correction): needs the registration correction API (polish backlog, brick 8) and keeping the sealed details after a refusal.
- The design's resolution buttons that need server work: "Give the online guest 216", "Post to a new folio", "Attach to city ledger", "Use Grace's change · reason needed".
- Discarding a refused payment with a reason, recorded on the server and in the owner's report; a server audit event for any discard, "Synced today" counts and a sync history, a manager's view of a revoked device's queue, other people's items by name.
- Notifications for refused changes (brick 6).
