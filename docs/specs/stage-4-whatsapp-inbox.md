# Guest inbox: WhatsApp

- **Status:** built (Stage 4 brick 6, 13 Dec 2026)
- **Stage:** 4 (brick 6 of `stage-4-plan.md`)
- **Module:** Booking Engine & Channel Manager, with Guests & Sales and Reservations & Front Desk
- **Walkthroughs:** `docs/journeys/direct-booking.md` (a chat that becomes a booking, new section); `front-desk-morning.md` (answering the overnight chats)
- **Screens:** none designed yet. **Guest inbox** (new page, built from the notifications and approvals inbox patterns, #29): conversation list beside the open chat; the New reservation sheet (#4) opened from a chat. Patterns recorded in `docs/design/CHANGES.md`; ui-designer checks it.
- **Decisions:** 0039 (Meta WhatsApp Cloud API directly, each hotel its own number), 0011 (providers behind interfaces), 0021 (`booking_engine` switch), 0025 (pg-boss jobs), 0030 (inventory locks).

- **Stage 6 (book from a chat, 25 Dec 2026):** the composer's **Send details list** and the booking sheet's **Send in the chat** (confirmation, Paystack link, transfer account) are specified in `stage-6-book-from-chat.md`.
## Problem
Nigerian guests ask about rooms, prices and directions on WhatsApp. Today that lands on one phone at the front desk: nobody else sees it, messages go unanswered at shift change, nobody knows who is handling which guest, and a chat that ends in "ok book me" is retyped into the system by hand. The hotel needs every WhatsApp chat in Vento, shared by the team, answered from any desk, with a booking started straight from the chat.

## Persona and job
- **Front desk / reservations** (Chiamaka Eze), all day on the desk PC or a phone: answers chats, takes one over, books from it.
- **Sales manager / GM** (Tunde Bello): sees who is handling what, assigns a chat, edits quick replies, deletes a guest's chat on request.
- **Owner** (Adaeze): can read every chat at her hotels.

## Success looks like
- An inbound message is in the inbox within 15 seconds of Meta's webhook; zero duplicates from replays.
- Every chat has a visible owner or sits in "Unassigned"; unread counts show on the nav.
- A chat to booking in under a minute, with zero retyping of the guest's name or number.

## User flow
1. Ada Okafor messages Kora Victoria Island's WhatsApp number: "Hi, do you have a room for 20–22 Dec?" Meta calls Vento's WhatsApp webhook (brick 3's, signed); the message is stored and a conversation opens for her number at that hotel. The nav shows **Guest inbox 1**.
2. Chiamaka opens **Guest inbox**: the list shows Ada's chat first (bold, unread dot, "Unassigned", "2 min"). She opens it (1 click): unread clears for everyone, she sees the chat and, above it, Ada's profile if her number matched one (name, past stays) or "New guest".
3. She clicks **Take over** (1 click): the chat shows "Chiamaka is handling this" to the team.
4. She picks a **quick reply** ("Rooms and prices") from the composer, edits it and sends (2 clicks). It goes out through the hotel's WhatsApp number; the message shows Sent, Delivered, Read as Meta reports.
5. Ada answers "Yes, book the Deluxe". Chiamaka clicks **New reservation** in the chat: the existing New reservation sheet opens with Ada's name and number filled (or her profile picked), source **WhatsApp**. She books; the chat shows the reservation number as a link.
6. At the end of her shift she clicks **Hand back** (the chat returns to Unassigned) or **Assign** to Tunde.
7. Three days later Ada hasn't written again and Chiamaka wants to follow up: outside the 24-hour window the composer is replaced by **Send follow-up template**, which sends the hotel's approved follow-up template; when Ada replies, free text opens again.

## Acceptance criteria

### Main path
- **In:** given a signed Meta webhook with a `messages` entry for a hotel's `phone_number_id`, then the message is stored once (unique on hotel × provider message id; a replay is a no-op), in a conversation keyed by hotel × guest phone (E.164, normalised); a new conversation is linked to a guest profile in the group when exactly one profile's normalised phone matches, else unlinked ("New guest"). Text is stored as sent; other kinds (photo, voice note, document, location, sticker) are stored as a line "Sent a photo · open WhatsApp to see it" (no media download). Brick 3's STOP handling keeps working and the STOP message also shows in the chat.
- **Out:** a staff reply is plain text (max 4,096 characters) sent through a new `WhatsAppProvider.sendText`; the row is written before the call with an idempotency key from the client (a double click or retry sends once), then gets Meta's id; status updates (sent, delivered, read, failed with the reason) come from the same webhook's `statuses` entries. A failed send shows **Try again**.
- **24-hour window:** free text only while the guest's last inbound message is under 24 hours old (server-checked). After that, only **Send follow-up template**: one template per hotel (name and language set on brick 3's WhatsApp channel card, default `vento_follow_up`, parameters guest first name and hotel name), sent only when Meta reports it approved; otherwise the composer says "Set up the follow-up template in Guest messages".
- **Unread:** a conversation's unread count is the inbound messages since anyone at the hotel last opened it; opening it clears it. The nav badge is the number of unread conversations at the hotels in view. The list polls every 15 seconds while the page is open (no sockets).
- **Handling:** each conversation has an optional handler (a member allowed at that hotel). **Take over** sets it to me (taking it from someone else needs a confirm: "Tunde is handling this. Take over?"), **Hand back** clears it, **Assign** picks a member who can answer chats at that hotel. The list filters: All, Unread, Mine, Unassigned; search by guest name or the last 4 digits of the number.
- **Quick replies:** up to 30 per hotel, title and text (plain, max 1,000 characters, placeholders guest first name and hotel name only); picked from the composer and editable before sending. Seeded defaults in Kora's voice (`ux-writing`).
- **New reservation from a chat:** opens the existing New reservation sheet with the linked profile, or name and phone prefilled; the booking goes through the existing booking service and inventory locks with reservation source **`whatsapp`** (new source value, label "WhatsApp") and the conversation id; on success the reservation is linked to the conversation and a system line "Booked VI-2612-0xxx" appears in the chat. A new guest created there is linked to the conversation.
- **Retention and deletion (NDPA):** messages are kept 12 months from the conversation's last message, then a daily job deletes the conversation and its messages. **Delete chat** (on a guest's request) needs a reason, deletes the conversation and its messages at once, and leaves only the audit event (no message text, phone masked).
- **Switch and hotel:** every inbox procedure needs the `booking_engine` feature on for the group (else not found). The page follows the selected hotel; All hotels lists chats from the hotels the person may answer, each with the hotel's name.
- **Demo:** the demo WhatsApp provider records sends in memory and approves the follow-up template; on local and test servers a **Send a demo message** button posts a guest message (typed, or one of Vento's own questions) through the same ingest path (never on production).

- **As built (review, 13 Dec 2026):** the open chat shows the guest's full number to people who answer chats at the hotel (so they can call); the list, search and audit events mask it. Reactions are ignored; messages older than 12 months and replays of a deleted chat's messages (ids kept without text) are dropped. A reply stuck in Sending for 2 minutes becomes Failed "Check before sending again". Linking a booking to a chat needs `inbox.answer` too.

### Organization isolation
- Conversations, messages and quick replies carry `organizationId` and `propertyId` from the hotel found by `phone_number_id` (webhook) or the session (staff); another group's conversation or message ids give "not found" (tested).

### Property scoping
- A member limited to Ikeja sees, answers, assigns and counts only Ikeja's chats; Assign lists only members allowed at that hotel (tested).

### Permissions, limits and approvals
- New matrix row **Answer guest chats** (`inbox.answer`): front desk, reservations, sales manager, duty manager, GM, group admin, owner. Quick replies edit and **Delete chat**: **Set up guest messages** (brick 3; GM, group admin, owner). New reservation: the existing reservation permission. No limits or approvals.

### Audit events
- `conversation.taken_over` (from whom), `conversation.handed_back`, `conversation.assigned` (to whom), `conversation.deleted` (reason, masked phone, message count), `quick_reply.changed`. Messages themselves are their own record, not audit events. Retention deletes are logged by the job (counts only).

### Leakage exceptions
- None.

### Offline behaviour
- The inbox needs a connection: offline it shows the offline banner, the last loaded list read-only, and the composer disabled with "You're offline. Reconnect to send." Sends are blocked, not queued (a chat reply sent hours late would confuse the guest).

### Business date
- A reservation made from a chat uses the hotel's business date like any desk booking. Retention uses wall-clock time (12 months), not the business date.

### Tax lines
- Not relevant (the booking uses the existing pricing).

### Foreign currency
- Not relevant.

### Availability locking
- Bookings from a chat go through the existing booking service and locks; nothing new.

### Empty, error and edge cases
- No chats: "No WhatsApp chats yet. When guests message your hotel's WhatsApp number, they appear here." Hotel not connected: "Connect WhatsApp in Guest messages to see chats here" with a link (people who can set up). A message for an unknown `phone_number_id`: ignored (200 to Meta). Send refused by Meta: Failed with the reason. A handler who loses access to the hotel: the chat shows Unassigned. A guest who changes number: a new conversation. Two profiles with the same number: not linked.

## Behind the scenes
- **Folio postings / Night audit / Ledger:** none.
- **Jobs:** `inbox.retention` daily at 03:00 Africa/Lagos (idempotent). Ingest runs inline in the webhook (one small transaction), not in a job.
- **Notifications:** none beyond the nav's unread badge (in-app notifications for every chat would drown the bell).
- **Provider:** `WhatsAppProvider` gains `sendText(credentials, { to, text })`; Meta adapter per current Cloud API docs; demo and memory providers implement it.

## UI copy
`ux-writing`. Page "Guest inbox"; filters All, Unread, Mine, Unassigned; buttons **Take over**, **Hand back**, **Assign**, **New reservation**, **Send**, **Send follow-up template**, **Delete chat**, **Try again**; "Chiamaka is handling this"; "Over 24 hours since Ada's last message. WhatsApp only allows an approved template now."; toast "Chat deleted".

## Out of scope
Instagram (brick 7), the assistant and its hand-over (brick 8), media download and sending files, voice calls, group chats, broadcasts or marketing, typing indicators, real-time sockets, merging conversations, chat notes, SLA timers, more than one follow-up template.

## Tests
- Service: ingest new/replay/unknown number/non-text; profile link on unique match only; send text inside the window and refused outside; follow-up template only when approved; idempotent send; status updates; unread and clear; take over/hand back/assign with audit and the confirm rule; assign only to members allowed at the hotel; quick replies limits; reservation from chat with source `whatsapp` and the link; delete with reason; retention job; switch off → not found; cross-organization and Ikeja scoping.
- Webhook: signed payload with messages and statuses from Meta's docs.
- e2e (desktop and phone): demo message arrives, take over, quick reply, send, New reservation from the chat; accessibility line for the Guest inbox, light and dark.

## Demo seed
Kora Victoria Island: two WhatsApp conversations: Ada Okafor's, unread, unassigned, asking about 20–22 Dec; Mr Mensah's (linked to his profile, his `+233…` number), taken over by Chiamaka, with a reply and a follow-up template. Five quick replies; the follow-up template approved in the demo provider. (The two Instagram ones come with brick 7.) A one-off script `apps/api/src/seed/whatsapp-inbox-once.ts` adds the same to an already-seeded database.
