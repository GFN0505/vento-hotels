# Channel manager: OTA reservations come in

- **Status:** built (Stage 4 brick 5, 8 Dec 2026)
- **Stage:** 4 (brick 5 of `stage-4-plan.md`)
- **Module:** Booking Engine & Channel Manager, with Reservations & Front Desk
- **Walkthroughs:** `docs/journeys/00-golden-thread.md` hop 1 (OTA variant) and hop 2; `front-desk-morning.md` (an OTA arrival and the overbooked alert)
- **Screens:** OTA conflict alert (#8) under Needs attention; reservation detail and tape chart show the channel and its reference; the Channels page (brick 4) gets an **Incoming** tab. Patterns recorded in `docs/design/CHANGES.md`.
- **Decisions:** 0010 (raw payload first, idempotent by channel reference), 0039 (Channex; OTA virtual cards out), 0007 (OTA bookings may pass the overbooking limit, flagged), 0030 (inventory locks).

## Problem
With brick 4, OTAs see the right rooms and prices, but every Booking.com, Expedia or Airbnb booking still has to be retyped at the desk from an email, often late and sometimes twice. The hotel needs OTA bookings, changes and cancellations to land in Vento by themselves as ordinary reservations, and to be told loudly when an OTA sold a room the hotel no longer has.

## Persona and job
- **Front desk** (Chioma): sees OTA arrivals on the tape chart and arrivals list like any booking, with the channel, its reference and how it is paid.
- **GM / duty manager** (Tunde): is told at once when an OTA booking couldn't fit, with the guest's and the channel's contact, and decides to relocate or walk.
- **GM / revenue**: checks the Incoming tab when something looks wrong.

## Success looks like
- Every OTA booking, change and cancellation the provider sends is a reservation (or a change to one) within a minute, with zero duplicates from replays.
- Zero silent overbookings: each one is an `overbooked` reservation under Needs attention within a minute, and channels get 0 for those nights.
- Zero retyping of OTA bookings at the desk.

## User flow
1. A guest books 2 nights in an Executive King at Kora Victoria Island on Booking.com. Channex sends the booking revision to Vento's webhook (or Vento pulls the feed). Vento stores the raw payload, acknowledges, and ingests it: reservation VI-2612-0xxx, source **OTA**, channel **Booking.com**, reference `4705123456`, "Paid by OTA" or "Pay at hotel" as the channel says. The desk gets "New Booking.com booking · Ada Okafor · 12–14 Dec". 0 clicks.
2. The guest changes the dates on Booking.com: the reservation's nights move in one transaction; the reservation's activity shows "Changed by Booking.com: 12–14 Dec → 13–15 Dec".
3. The guest cancels on Booking.com: the reservation is cancelled ("Cancelled by Booking.com"), nights released, no penalty posted (the OTA keeps its own).
4. The last Executive King was sold at the desk a moment earlier: the OTA booking is still recorded, status **overbooked**, under **Needs attention**: "Booking.com sold an Executive King you no longer have · 12–14 Dec · Ada Okafor · call +234… · Booking.com reference 4705123456", with **Open reservation**. Channels get 0 for those nights. Tunde relocates (moves to another type or room, the existing modify) or walks the guest (cancel with a reason); either clears it.
5. **Channels › Incoming** lists each received revision: when, channel, reference, kind (new, modified, cancelled), result (Taken, Overbooked, Ignored as older, Needs a look with the reason), with **Try again** on one that needs a look.

## Acceptance criteria

### Main path
- Given a webhook from the provider (authenticated per its docs) or a pulled revision, then the raw payload is stored first (`channel_event`: hotel, provider, channel, channel reference, revision id, kind, raw JSON, received at, processed at, result, error, attempts) and acknowledged to the provider only after it is ingested or recorded as needing a look; processing runs in a pg-boss job.
- Idempotent by (hotel, channel, channel reference): a unique constraint on the reservation; a replayed revision is a no-op; a revision older than the one applied is "Ignored as older".
- **New:** in one transaction, through the existing booking service and inventory locks (room type then date order): mapped room type and rate plan from brick 4's mapping, nights, party, prices per night as sent (stored as the booking's quoted amounts, NGN), guest matched by the booking site rule (phone, email and name all match a profile in the group) else new, the channel's guest notes in notes, status `confirmed`, source `ota`, channel, channel reference, payment "Paid by OTA" or "Pay at hotel" from the payload; the actor is the channel ("Booking.com"), no person, no device. Restrictions and min stay don't block (the OTA already confirmed it). Writes `ari_change`.
- If a night has no room left within rooms + overbooking limit, the booking is still taken: status **overbooked** (counts in booked, shows as −n on the tape chart), Needs attention for the GM, duty and front desk roles (in-app; the owner's report lists it), and an immediate push of 0 for those nights.
- **Modify:** matched by reference; dates, room type, party and prices applied as a diff under the same locks, releasing and re-taking nights in one transaction; history kept. A reservation already checked in isn't changed: the event is "Needs a look · guest already checked in".
- **Cancel:** the existing cancel service, reason "Cancelled by <channel>", no penalty, nights released. A cancelled one stays cancelled whatever arrives after.
- An unmapped room type or rate code, a hotel not connected or a payload that doesn't parse is never guessed: "Needs a look" with the reason, Needs attention for the GM, the raw payload kept; **Try again** after fixing the mapping.
- The overbooked state clears when the reservation is moved to a type with rooms left, its nights fit again, or it is cancelled.
- Payment: nothing is posted; OTA virtual cards are not read or stored (decision 0010) — a card in the payload is dropped before storing the raw JSON.

### Organization isolation
- The webhook finds the hotel by a per-connection secret in its URL (as the Paystack and messaging webhooks); another group's references and ids give "not found" (tested).

### Property scoping
- Each event belongs to one hotel; Incoming needs `rates.edit` at that hotel and shows guests' names in full (and the reservation link) only to someone who also reads reservations there, else initials ("A. O."); Try again needs `rates.edit` and `reservation.manage` at that hotel (it books, changes or cancels); reservations follow the existing scoping (tested with a member limited to Ikeja).

### Permissions, limits and approvals
- Ingest needs none (the channel is the actor). Try again: `rates.edit` and `reservation.manage`. Relocating or walking an overbooked guest: the existing reservation permissions.

### Audit events
- `reservation.created`, `reservation.modified`, `reservation.cancelled` with actor the channel, the reference and the revision id; `reservation.overbooked`; `channel_event.retried` (who).

### Leakage exceptions
- None new. An overbooking shows in the owner's daily report as an attention line.

### Offline behaviour
- Ingest is server-side. The desk sees OTA bookings when its device syncs; an overbooked alert needs a connection.

### Business date
- A booking's booked date is the hotel's business date at ingest; arrivals before the business date are "Needs a look".

### Tax lines
- Prices as sent are the stay's quoted amounts; night audit posts room charges and tax lines from our rules as for any booking. A difference with the OTA's tax isn't corrected.

### Foreign currency
- A payload in another currency is "Needs a look · currency" (NGN only in this brick).

### Availability locking
- Same locks as the desk. The last-room race (an OTA booking and a desk booking at once) never sells twice silently: one gets the room, the other the OTA's is overbooked (tested).

### Empty, error and edge cases
- Incoming empty: "Nothing has come in from your channels yet." Duplicate, out-of-order, modify before new (stored, retried when the new arrives, else "Needs a look" after 20 minutes, before Channex's 30-minute warning email), cancel of an unknown booking ("Ignored · not in Vento").

## Behind the scenes
- **Folio postings / Night audit:** none new; OTA stays are charged at night audit like any stay.
- **Jobs:** `channels.ingest` (retries 1, 5, 15 min); a pull job every 5 minutes if the provider needs it.
- **Notifications:** desk roles "New <channel> booking"; GM, duty and front desk "<channel> sold a room you no longer have" (in app).
- **Provider:** `ChannelProvider` gains `parseWebhook`, `fetchRevisions`, `ackRevision`; Channex booking revisions per its current docs; the mock can send new, modify, cancel and an overbooking (a "Send a demo booking" button on local and test servers only).

## UI copy
`ux-writing`. Source label "OTA"; channel badge "Booking.com"; "Paid by OTA", "Pay at hotel". Needs attention as above. **Try again**, **Open reservation**.

## Out of scope
OTA virtual cards and charging them, commission, the parity view, guest profile merge (brick 9), currencies other than NGN, automatic relocation, messages to OTA guests.

## Tests
- Service: new, modify, cancel; replay no-op; older revision ignored; modify before new; cancel unknown; unmapped code; checked-in modify; overbooked path with push of 0 and clear on move/cancel; last-room race with the desk; card data dropped; guest matching; cross-organization and Ikeja scoping.
- Channex fixtures: booking revision payloads from its docs (new, modified, cancelled).
- e2e (desktop and phone) with the mock: a demo booking arrives on the tape chart; the overbooked alert; accessibility line for Incoming, light and dark.

## Demo seed
Kora Victoria Island: three mock OTA bookings (one new, one modified, one cancelled) and one **overbooked** arrival under Needs attention. A one-off script `apps/api/src/seed/ota-bookings-once.ts` adds the same to an already-seeded database.
