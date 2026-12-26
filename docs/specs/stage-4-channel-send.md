# Channel manager: connect and send

- **Status:** built (Stage 4 brick 4, 8 Dec 2026)
- **Stage:** 4 (brick 4 of `stage-4-plan.md`)
- **Module:** Booking Engine & Channel Manager
- **Walkthroughs:** `docs/journeys/00-golden-thread.md` hop 2 (channels see one fewer Executive King); `front-desk-morning.md` step 6 note (the OOO pushes)
- **Screens:** Rates and restrictions grid, channel status (#8: the Rate calendar gets a channel status line); Channel mapping and sync log (partial #8) as **Rates & channels › Channels**. Patterns recorded in `docs/design/CHANGES.md`.
- **Decisions:** 0010 (one provider behind `ChannelProvider`, a `mock`), 0039 (Channex; restrictions `closed`, `closed_to_arrival`, `min_stay` only), 0021 (behind the `booking_engine` switch), 0030 (inventory rows and locks).

## Problem
Hotels sell most rooms through Booking.com, Expedia and Airbnb, and today someone types closures and prices into each extranet by hand. When the desk sells the last King, the OTAs still show it until someone remembers. The hotel needs every change to availability, price or restriction in Vento to reach its channels within a minute, without anyone touching an extranet.

## Persona and job
- **GM / revenue** (Tunde Bello), desktop, once per hotel: connects the hotel, ticks which room types and rate plans go to which channel.
- **GM / revenue**, any device, daily glance: sees on the Rate calendar that channels are up to date, or that a push failed and is being retried; forces a full resync after a problem.
- **Vento team**, once per pilot: creates the hotel's property in Channex and gives the GM its id (or uses the mock for demos).

## Success looks like
- A booking, cancellation, modification or out-of-order change is pushed within 60 seconds of commit (debounce + one push), and a rate or restriction change within 60 seconds of the last one in a run of edits (4 minutes at most from the first), measured in the sync log.
- Zero pushes of an unmapped room type or plan, and zero pushes of availability above the tape chart's Available figure.
- A failed push is visible on the Rate calendar within one minute and retried without anyone asking.

## User flow
1. Tunde opens **Rates & channels › Channels** at Kora Victoria Island. Not connected: "Connect a channel manager" with provider (**Channex**; **Demo channels** only on local and test servers), the Channex property id and API key (sealed, never shown again). **Connect** checks the credentials with the provider, then shows the channels the provider reports (Booking.com, Expedia, Airbnb). 2 clicks + typing.
2. **Mapping:** a table per channel: each room type × each active rate plan (not corporate-only) with a switch and, for Channex, the provider room type and rate plan picked from the lists the provider returns (the mock fills them in). **Save mapping** queues a full resync of the hotel. 1 click per row + Save. **Refresh from Channex** picks up a channel, room type or rate plan added in Channex later, without disconnecting; the mapping stays and nothing is sent until Save mapping.
3. From then on every change is pushed: the Rate calendar shows "Channels up to date · 2 min ago" or, in red, "Channels: last push failed 14:32 · retrying at 14:37" with **Open sync log**.
4. **Sync log** (same page, a tab): each push with when, kind (Change / Full resync), what (room types, dates, availability · rates · restrictions), result (Sent, Failed with the provider's message, Retrying) and attempts. Filters: result, date.
5. **Full resync** (button on the page, confirm "Send 500 days of availability, rates and restrictions to every mapped channel?") queues one.
6. **Disconnect** (with a reason) stops pushes; mapping is kept for a reconnect.

## Acceptance criteria

### Main path
- Given a connected hotel, when a transaction changes availability (book, modify, cancel, no-show release, check-out early, out-of-order / back in service), rates (plan prices, date prices, derived plans through their parent) or restrictions (`closed`, `closed_to_arrival`, `min_stay`), then that transaction writes an `ari_change` row (hotel, room type or null for all, rate plan or null, date range, kind) — never from outside a committed transaction. Unconnected hotels write nothing.
- A pg-boss job per hotel runs at most once per 5 seconds (debounce with a singleton key), takes every pending change, coalesces date ranges per room type and kind, **reads current values after commit** from the same `room_type_inventory` rows and the rate calendar the booking site uses, and pushes one batch through `ChannelProvider.pushAri`, respecting the provider's batch size and rate limit. Availability goes on the next run. Rates and restrictions are held until nobody has changed one for 45 seconds, 3 minutes at most, so edits to several plans go as one call (Channex's certification asks for it); a full resync or a retry takes them along at once.
- Availability pushed = the tape chart's Available figure per type and night (never adds the overbooking limit), floored at 0. Rates = the all-in price per night for the mapped plan and room type at the plan's base occupancy, NGN, as the booking site shows it. Restrictions = `closed` → stop sell, `closed_to_arrival`, `min_stay` (arrival-based); nothing else.
- Only mapped and active (room type, rate plan, channel) rows are pushed; an archived room type or plan stops being pushed and its mapping shows "Archived · not sent".
- Given a push fails (network, 5xx, 429, provider validation), then the log row is Failed with the provider's message and the job retries at 1, 5, 15 and 60 minutes, then hourly for 24 hours, each retry re-reading current values. While a retry waits, new rates and restrictions wait with it but availability goes ahead on its own (not counted towards the alert), and one refused value never stops the rest of a push; a later successful push of the same ranges marks the earlier failures "Covered by a later push". After 3 failed attempts the GM and revenue roles get an in-app notification "Channels aren't updating at Kora Victoria Island".
- The provider's reference for each accepted call (Channex's task ids) is kept on the push and shown in the sync log under **Channex reference**.
- Full resync sends 500 days (configuration), one call for availability and one for rates and restrictions, from the business date for every mapped row; it runs after Save mapping, on the button, and after Connect.
- The `mock` provider records every push in memory (and in the log) and can be told to fail the next push (tests and demo).

### Organization isolation
- Connections, mappings, changes and log rows carry `organizationId`; another group's ids give "not found" (tested). The provider key is sealed per hotel (as the WhatsApp token) and never returned, logged or audited.

### Property scoping
- Everything is per hotel. Channels needs `rates.edit` at that hotel; reading the status line and the log needs rate calendar read access there (tested with a member limited to Ikeja).

### Permissions, limits and approvals
- Connect, refresh, mapping, full resync and disconnect: `rates.edit`. Disconnect needs a reason. No approvals.

### Audit events
- `channel_connection.connected`, `channel_connection.refreshed` (names before/after, only when something changed), `channel_connection.disconnected` (reason), `channel_mapping.changed` (before/after rows), `channel_sync.resync_requested`. Individual pushes are in the sync log, not audit events.

### Leakage exceptions
- Not relevant.

### Offline behaviour
- Channels page and the status line need a connection ("You're offline. Channel status will update when you're back."). Changes made at the desk offline write their `ari_change` when they sync, in the same transaction.

### Business date
- Pushes cover dates from the hotel's business date; past dates are never sent.

### Tax lines
- Rates pushed are all-in (tax-inclusive) prices as quoted by the booking site. No folio postings.

### Foreign currency
- Not relevant (NGN only).

### Availability locking
- The push reads after commit from the same inventory rows the locked booking changed, so channels never see a room that is already sold. Writing `ari_change` adds no new locks.

### Empty, error and edge cases
- Not connected: the status line reads "Channels not connected · Connect" (for `rates.edit`) or nothing. Connected, nothing mapped: "Nothing is sent yet. Map a room type to a channel." Wrong credentials: "Channex didn't accept that property id and key." Provider down at Connect: "Channex isn't answering. Try again in a minute." `booking_engine` switch off: page and pushes off.

## Behind the scenes
- **Folio postings / Night audit / Ledger:** none. Night audit moving the business date drops the past night from the window (no push needed).
- **Jobs:** `channels.push` (debounced per hotel, retries above), `channels.resync`. Log rows kept 90 days.
- **Notifications:** in-app to GM and revenue after 3 failed attempts; one per hotel until a push succeeds.
- **Provider:** `apps/api/src/integrations/channels/provider.ts` (`ChannelProvider`: `checkConnection`, `listChannels`, `listProviderRooms`, `pushAri`), `mock/`, `channex/` (Channex's current API docs are the source of truth: availability, restrictions and rates endpoints, batch sizes, rate limits). Env: `CHANNEX_BASE_URL` (staging or production). Bookings coming in are brick 5.

## UI copy
`ux-writing`. **Connect**, **Save mapping**, **Full resync**, **Disconnect**, **Open sync log**. Status line: "Channels up to date · 2 min ago", "Sending changes…", "Channels: last push failed 14:32 · retrying at 14:37". Toasts: "Mapping saved. Sending everything to your channels." "Full resync queued."

## Out of scope
Bookings from channels (brick 5), per-channel allocation or price markups, `max_stay` and `closed_to_departure`, commission, the rate parity view, OTA content (photos, descriptions), a second provider, a nightly scheduled resync.

## Tests
- Service: `ari_change` written by book, cancel, modify, OOO, rate and restriction edits and only for connected hotels; debounce coalescing; current values read after commit (availability = Available, never the overbooking limit; derived plan price; three restrictions); only mapped rows; retries and "covered by a later push"; failure notification once; full resync window; credentials sealed; cross-organization and Ikeja scoping; switch off.
- Channex adapter: payload shape against recorded fixtures from its docs (no live calls in CI).
- e2e (desktop and phone) with the mock: connect, map, sell a room at the desk, see the push in the log and the status line; accessibility line for Channels, light and dark.

## Demo seed
Kora Victoria Island connected to **Demo channels** with Booking.com, Expedia and Airbnb mapped for every room type and BAR; a log with recent successful pushes and one failed push followed by its successful retry. Kora Ikeja not connected. A one-off script `apps/api/src/seed/channels-once.ts` adds the same to an already-seeded database.
