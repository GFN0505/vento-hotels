# Stage 3 brick 6: post to room

Plan row 6 of [stage-3-plan.md](stage-3-plan.md). A waiter, cashier, F&B manager or GM charges a billed check to an in-house guest's folio. Offline too, from the tablet's saved in-house list.

**Decided (owner, 8 Dec 2026):** ⚑ 5 as recommended. **No guest PIN.** The waiter types the room; the screen shows "Room 502 · Mr Daniel Mensah · in house"; the guest signs the printed bill, which keeps a signature line. The desk gets one switch per stay, **Room charges allowed** (on by default; turning it off needs a reason, e.g. "Pays cash only"). **No numeric credit limit.**

## Rules
- **Post to room** (`pos.check.postToRoom`, permission `pos.post_to_room`, needs `restaurant_pos` and `front_desk`): on a **billed** check with no payment on it. The command names the room and the stay the tablet saw there. The server re-checks that the stay is checked in, in that room, at this hotel, and that its switch is on, under the reservation's lock.
- **Where it lands:** the folio the stay's routing picks for extras, as minibar does: Folio A, or Folio B (or the group's master folio) when the stay routes **everything**. Business date of the hotel. One posting per item category (food `pos_food`, drinks `pos_drinks`), source `pos`, reference "Check 42", description "Calabash restaurant · Table 12 · Check 42", each with its tax lines backed out of the all-in price. The postings add up to the check's total to the kobo.
- **The check** goes `billed → posted_to_room`, remembering the stay, folio, room number and guest's name, and leaves the table map. The 80mm room slip prints: the bill, "Charge to room 502", the guest's name and a signature line. An audit event `pos_check.posted_to_room` (who, check, total, room, guest, folio, postings).
- **Refused, and the check stays billed** (pay it another way): no guest in that room ("Room 502 has no guest in house…"); switch off ("Room 502 can't take room charges. Send the guest to the front desk."); the folio closed; a payment already on the check; the check not billed; not permitted. Offline, a refusal at sync goes to Needs attention.
- **Switch** (`folios.setRoomCharges`, `folio.post`): per stay, in house, on the folio page next to Folio B pays. Off needs a reason (pills: Pays cash only, Guest request, Card on hold, Other); on needs none. Audit event `folio.room_charges_set` with the reason.
- **In-house list** (`pos.inHouse`): room, display name (title, first and last name), stay id, switch. No contact or ID data. Kept on the tablet through a PIN lock and read again each time the sheet opens online; offline the saved copy answers.
- Replays: the command key is kept in `pos_check_commands` (kind `post`), so a resend posts once.

## Data (migration 0050)
`stays.room_charges_allowed` (default true) and `room_charges_reason`. `pos_checks.posted_at`, `posted_stay_id`, `posted_folio_id`, `posted_room_number`, `posted_guest_name`; status `posted_to_room`. `pos_check_commands` kind `post`. Charge codes `pos_food`, `pos_drinks`; posting source `pos`.

## Screens
On the bill sheet, **Post to room** (next to Take payment): room number, the guest's line, **Post and print**. Lazy-loaded. On the folio page, **Room charges: Allowed · Off** beside the routing control.

## Not built (needs the owner's OK)
- A **part-paid** check can't go to a room (pay the rest here), and no part of a bill goes to a room with the rest paid.
- No undo of a posting from the outlet; the desk corrects it on the folio.
- Ledger revenue posting for outlet sales is brick 8 / Stage 5.

## Tests
`apps/api/src/pos/room.test.ts` (Folio A with tax lines, once; Folio B routing; the switch and its reason; empty room, unbilled and part-paid; permission and isolation), e2e `post-to-room.spec.ts` (desktop with offline, phone), accessibility line light and dark.
