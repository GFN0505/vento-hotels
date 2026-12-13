# Guest inbox: Instagram

- **Status:** built (Stage 4 brick 7, 13 Dec 2026)
- **Stage:** 4 (brick 7 of `stage-4-plan.md`)
- **Module:** Booking Engine & Channel Manager, with Guests & Sales and Reservations & Front Desk
- **Walkthroughs:** `docs/journeys/direct-booking.md` (the chat section gets an Instagram variant)
- **Screens:** Guest inbox (brick 6) gets a channel badge and a channel filter; the Channels card in Guest messages gets an Instagram block. No new page. Patterns recorded in `docs/design/CHANGES.md`.
- **Decisions:** 0039 (Meta directly: one Vento Meta app, each hotel links its own Instagram professional account), 0011, 0021 (`booking_engine` switch), 0025.

## Problem
Many guests, younger ones and Lagos weekenders especially, find the hotel on Instagram and ask in a DM. Those DMs sit on someone's phone in the Instagram app, outside the inbox the team now uses for WhatsApp. The hotel needs Instagram DMs in the same Guest inbox, with the same rules.

## Persona and job
Same as brick 6: front desk and reservations answer, sales manager and GM assign and set up, the owner reads.

## Success looks like
- An Instagram DM is in the Guest inbox within 15 seconds of Meta's webhook; zero duplicates from replays.
- Staff answer WhatsApp and Instagram from one list, with no second app.

## User flow
1. Tunde connects Instagram on **Guest messages › Channels**: the hotel's Instagram professional account id and an access token (encrypted, shown masked), **Check connection** shows "@korahotels_vi".
2. A guest, @tolu.travels, sends Kora Victoria Island's Instagram a DM: "How much is a Deluxe this weekend?" A conversation opens in the Guest inbox with an **Instagram** badge, the guest's name and @username from Instagram, unread.
3. Chiamaka takes it over, answers with a quick reply, and books from the chat with **New reservation** (source **Instagram**), exactly as on WhatsApp.
4. The list filter **Channel: All · WhatsApp · Instagram** narrows the list.

## Acceptance criteria

### Main path
- **Connection:** per hotel, the Instagram professional account id and token (encrypted at rest like the WhatsApp token, never logged, masked in the UI and audit), checked with Meta's profile call; `guest_messages.channel_changed` audited. Unique account id across hotels (a second hotel can't claim it).
- **In:** a signed Meta webhook (`object: "instagram"`, `X-Hub-Signature-256` with the Vento app secret, the same verify handshake as WhatsApp) finds the hotel by the recipient account id; each `messaging` entry with a message is stored once (unique on hotel × channel × Meta message id; a replay is a no-op), in a conversation keyed by hotel × channel × the guest's Instagram-scoped id. The guest's name and @username are fetched once when the conversation opens (shown as "Instagram guest" if the call fails). Text as sent; attachments, story replies and story mentions as a line ("Sent a photo · open Instagram to see it", "Replied to your story"); reactions ignored. An echo of a message the hotel sent from the Instagram app is stored as outbound "Sent from Instagram"; echoes of Vento's own sends are ignored. A guest's unsend deletes that message's text.
- **Out:** plain text up to 1,000 characters through the provider's Instagram send, with brick 6's idempotency key, statuses and Try again (Instagram reports read, not delivered).
- **Window:** free text while the guest's last message is under 24 hours old. Between 24 hours and 7 days, a reply goes with Meta's `HUMAN_AGENT` tag (the composer says "Over 24 hours · Instagram allows a reply from a person for 7 days"). After 7 days the composer is closed: "Instagram doesn't allow replies 7 days after the guest's last message. Ask them to message again." There is no template on Instagram. All checked on the server.
- **Profiles:** Instagram gives no phone, so a conversation isn't linked to a profile automatically; it is linked when a reservation is made from it (as brick 6).
- **Everything else is brick 6's:** unread, take over, hand back, assign, quick replies, Delete chat and its tombstones, the 12-month retention job, property scoping, the `booking_engine` switch, `inbox.answer`.
- **Provider:** the messaging provider gains a channel kind (`whatsapp` | `instagram`); an `InstagramProvider` (Meta Instagram messaging adapter per Meta's current docs, plus demo and memory providers) with `sendText`, `check`, `profile`. Nothing else in the inbox changes shape beyond the channel column.
- **Reservation source** `instagram` (label "Instagram").
- **Demo:** **Send a demo message** offers WhatsApp or Instagram on local and test servers.
- **As built (13 Dec 2026):** the adapter uses Meta's Instagram API with Instagram Login (graph.instagram.com, `/{account id}/messages`, the profile call `/{IGSID}?fields=name,username`, Check connection `/me?fields=user_id,username`, refused if the token is for another account), so no Facebook Page token is stored. A story reply keeps the guest's words after "Replied to your story:" (a reply with no words is the line alone). The counts beside the list filters follow the Channel filter; the nav badge counts both channels. Instagram gives no number, so a booking from an Instagram chat asks for a phone or email at the desk as any new guest does. Read receipts mark the message seen and every earlier reply in the chat. Demo Instagram's handle is the hotel's name ("kora_ikeja") unless seeded (@korahotels_vi). Meta's 1,000 limit is UTF-8 bytes, so the server and the composer count bytes ("Too long for Instagram. Shorten the reply."). Only a connection Meta confirmed routes messages and holds the account (or, on WhatsApp, the number): an unconfirmed claim neither receives DMs nor blocks the real owner. A new chat's profile call runs in a pg-boss job (`inbox.instagram_profile`), never in the webhook's request. A guest's unsend replaces the message's text with "Unsent a message" without an audit event: the message itself is the record, as for every chat message.

### Organization isolation
- The hotel comes only from the recipient account id (webhook) or the session; another group's ids give "not found" (tested).

### Property scoping
- As brick 6; an Ikeja-only member sees no Victoria Island Instagram chats (tested).

### Permissions, limits and approvals
- As brick 6. Connecting Instagram: **Set up guest messages**.

### Audit events
- `guest_messages.channel_changed` for Instagram (token never in before/after); the rest as brick 6.

### Leakage exceptions
- None.

### Offline behaviour
- As brick 6 (read-only, sends blocked).

### Business date
- As brick 6.

### Tax lines
- Not relevant.

### Foreign currency
- Not relevant.

### Availability locking
- Bookings from a chat use the existing booking service and locks.

### Empty, error and edge cases
- Instagram not connected: the Channels card says what's missing; the inbox empty state names both channels. Unknown recipient id: ignored with 200. Token refused: "The access token was refused. Paste a new one." A message to a guest who blocked the account: Failed with Meta's reason.

## Behind the scenes
- **Folio postings / Night audit / Ledger:** none.
- **Jobs:** none new (brick 6's retention job covers both channels).
- **Notifications:** none beyond the unread badge.

## UI copy
`ux-writing`. Badge "Instagram"; filter "Channel"; Channels block "Instagram", **Check connection**; composer lines as above.

## Out of scope
The assistant (brick 8), Facebook Messenger, comments on posts, sending media, ice breakers and persistent menus, story replies from the hotel, profile matching by name.

## Tests
- Service: ingest new/replay/unknown account/attachment/story reply/echo/unsend; profile fetch and its fallback; send inside 24 hours, with `HUMAN_AGENT` up to 7 days, refused after; channel filter; reservation source `instagram`; cross-organization and Ikeja scoping; Delete chat tombstone works for Instagram ids.
- Webhook: signed payloads from Meta's Instagram messaging docs; a bad signature is refused.
- e2e: an Instagram demo message arrives and is answered; accessibility unchanged pages still pass.

## Demo seed
Kora Victoria Island: Instagram connected in the demo provider (@korahotels_vi); two Instagram conversations: @tolu.travels asking about the weekend, unread and unassigned; @ngozi.eats, handled by Chiamaka, with a reply. A one-off script `apps/api/src/seed/instagram-inbox-once.ts` adds the same to an already-seeded database.
