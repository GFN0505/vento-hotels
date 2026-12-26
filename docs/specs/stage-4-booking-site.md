# Booking site (direct booking per hotel)

- **Status:** built (Stage 4 brick 1)
- **Stage:** 4 (brick 1 of `stage-4-plan.md`)
- **Module:** Booking Engine & Channel Manager
- **Walkthroughs:** new `docs/journeys/direct-booking.md` (a guest books Kora Victoria Island on a phone; Chiamaka sees it on the tape chart)
- **Screens:** Booking engine (public) #9: `BookingDesktop`, `BookingRooms`, `BookingCheckout`, `BookingDone`. Booking site settings: pattern (Rates & channels › Booking site), recorded in `docs/design/CHANGES.md`.
- **Decisions:** 0039 (one link per hotel on our domain; pay at the hotel in this brick, Paystack in brick 2; restrictions `closed`, `closed_to_arrival`, `min_stay`), 0019 (one origin), 0021 (`booking_engine` switch), 0030 and non-negotiable 4 (inventory locks), 0032 (all-in prices).

## Problem
A Nigerian guest who finds Kora on Instagram or Google today has to call or WhatsApp the desk, wait, and send a transfer screenshot; many give up, and the rest go through an OTA that keeps 15–18%. The hotel needs its own page where a guest picks dates, sees what is free at the real all-in price, and books in a minute on a weak phone connection, landing on the tape chart like any desk booking.

## Persona and job
- **Guest** on their own phone (mid-range Android, 3G), once per trip: find a room for their dates and book it without calling.
- **GM or reservations manager** (Edit rates and restrictions row) on desktop, once at setup and occasionally: turn the site on, write the room texts, add photos, choose which plans sell online.
- **Chiamaka Eze** (front desk): sees the booking arrive and checks the guest in as usual.

## Success looks like
- A guest goes from link to confirmation in under 60 seconds and 4 screens (dates → room → details → done).
- The first screen loads in under 2 seconds on slow 3G; the public pages are a separate small bundle, not the staff app.
- No booking ever breaks a restriction, a closed date or the inventory: the site never sells past rooms left (it ignores the overbooking limit).
- The desk sees the booking within seconds: on the tape chart, in arrivals, and as a notification.

## User flow
1. Tunde (GM) opens **Rates & channels › Booking site**: switch **On**, the link `/book/kora-victoria-island` (editable, unique) with Copy and Open, check-in and check-out times, the cancellation text, the hotel's phone and WhatsApp, a cover photo, and per room type a photo and a two-line description. Per rate plan, **On the booking site** (on by default for plans anyone can book; never for corporate-only plans).
2. A guest opens the link: the hotel name, cover photo, dates and guests (adults, children) — `BookingDesktop`.
3. **See rooms** — `BookingRooms`: each room type with rooms left for every night, its photo and text, and each plan with the all-in total for the stay ("₦270,000 for 2 nights · includes taxes and service charge"), cancellation in one line, and "Only 2 left" when 3 or fewer. Types with none left show "Sold out for these dates". A plan whose restriction blocks the dates shows why ("Minimum 2 nights", "No arrivals on this date") and isn't bookable.
4. **Book** on a plan, rooms 1–4 of that type — `BookingCheckout`: first name, last name, phone (+234 by default, any country allowed), email (optional, recommended), arrival time (optional), a note to the hotel (up to 300 characters), the privacy line, the summary beside it, and **Confirm booking · Pay at the hotel**.
5. `BookingDone`: "You're booked", the reservation number, dates, room, total, "Pay at the hotel on arrival", the hotel's address, phone and WhatsApp, and **Manage booking** (a private link).
6. Chiamaka gets a notification "New booking on the site · Ada Okafor · 2 nights from 2 Dec", and the reservation is on the tape chart, unassigned, source `booking_engine`.
7. Manage booking (from the link): the booking, and **Cancel booking** while it's free to cancel under the plan's policy; after that, "Call the hotel to change or cancel" with the phone.

## Acceptance criteria

### Main path
- Given the switch is off or the `booking_engine` feature is off for the group, then `/book/<slug>` says "This hotel isn't taking online bookings right now." with nothing else about the hotel.
- Given the hotel's taxes aren't set up, then the site can't be switched on (**Set up taxes first**, with a link to Settings › Taxes). If it's already on, `/book/<slug>` says "Online booking isn't open yet" with the hotel's phone and WhatsApp, and calendar, rooms and confirm answer 409 `SITE_NOT_OPEN`.
- Given dates, then arrival is on or after the hotel's business date and on or after today in the hotel's time zone, stay length 1–30 nights, arrival at most 365 days ahead; otherwise the form explains which.
- Given a room type, then the site offers it only when every night has rooms left ≥ the rooms asked for (rooms left, never bookable with the overbooking limit), and only plans that are active, on the booking site, not corporate-only, open on those dates, allow arrival that day, and meet min stay (plan floor and arrival-date row). Occupancy limits of the room type apply.
- Given prices, then totals come from the same quote service as New reservation (all-in, tax lines in force each night), formatted ₦ with no kobo when whole; the guest never sends a price, the server re-quotes at Confirm.
- Given **Confirm**, then one transaction through `bookInTx`: locks in the standard order, re-checks rooms left and restrictions, creates a `confirmed` reservation with source `booking_engine`, channel "Booking site", the guest (matched by the group's matching rule: phone or email naming exactly one profile, plus the first and last name, ignoring case, accents and spaces, since Stage 4 brick 9; messages go to the contact typed here, never the profile's (`stage-4-guest-profiles.md`); built in brick 1 as phone, email and name all matching; otherwise new), one stay per room, no guarantee, no deposit, and the note and arrival time. If rooms ran out meanwhile: "Someone just booked the last room. Pick another room or other dates." and the rooms step refreshes. A double tap or a retry with the same idempotency key returns the same booking.
- Given an active booking at the hotel (made on the site or by the desk) with the same phone or email and a night in common, then Confirm books nothing and asks (26 Dec 2026): "You already have booking VI-2612-0041 for these nights." with **Open my booking** and **Book another room**. The number and link show only in the browser that made the booking, because anyone can type someone else's phone; elsewhere it says to check their messages or call the hotel. **Book another room** books it. Two tabs sent at once queue on the guest's phone and email, so only one gets through.
- Given the booking, then a front-desk notification goes to the hotel's desk roles (Stage 2 notifications), and the confirmation page and manage link work at once. The confirmation message by email, SMS or WhatsApp comes with brick 3.
- Given the manage link, then it is a random 16-character token (12 bytes base64url), not the reservation id; it shows only that reservation and allows **Cancel** only while the plan's policy charges nothing; cancel goes through the existing cancel service, releasing nights, reason "Cancelled by the guest online".
- Given the settings, then the slug is lowercase letters, digits and hyphens, 3–60 characters, unique across all groups; changing it breaks the old link (confirm says so). Photos go to object storage, at most 5 MB each, JPEG/PNG/WebP, resized for phones, served through public cached URLs that don't reveal ids; a room type's photo and text are optional.

### Organization isolation
- Public reads and the booking resolve the hotel only from the slug and act only within its organization and property; the manage token reads only its reservation. Settings use the organization from the session; another group's ids give "not found" (tested).

### Property scoping
- Settings for a hotel need access to that hotel (tested with a member limited to Ikeja). A booking on Victoria Island's site can never touch Ikeja's inventory or plans.

### Permissions, limits and approvals
- Settings: the **Edit rates and restrictions** row (personal sign-in, connection). Public pages need nothing. No limits, no approvals. Desk users see the booking with their existing reservation permissions.

### Audit events
- `booking_site.settings_changed` (before/after), `booking_site.photo_changed`, `rate_plan.booking_site_changed`; `reservation.created` and `reservation.cancelled` with actor "Booking site" (no person, device none), source `booking_engine`, the client IP's hash, and the hotel's business date.

### Leakage exceptions
- None.

### Offline behaviour
- The public pages need a connection ("Couldn't load. Check your connection and try again." with Try again); the staff service worker never answers for `/book/`. Settings are online only ("Needs a connection").

### Business date
- Arrival can't be before the hotel's business date; the booking and its audit carry the business date.

### Security and abuse
- Rate limits per IP on public reads and on Confirm (existing `rate-limit.ts`), a hidden honeypot field, and the idempotency key. No CAPTCHA service. Inputs validated by shared zod schemas; the note is plain text. Guest personal data never in URLs or logs (NDPA).

## UI copy
Follow `ux-writing`. Buttons: **See rooms**, **Book**, **Confirm booking**, **Manage booking**, **Cancel booking**. Empty: "No rooms left for these dates. Try other dates or call us on <phone>." Privacy line: "We use your details only for this booking. See how we handle your data." (link to the hotel's privacy text, a plain default).

## Pay by transfer (Stage 6)
A hotel whose company has no Paystack can ask for a deposit or the full stay by bank transfer instead: the booking is held as **Awaiting transfer** until the desk confirms the money or the hold's time runs out. See `stage-6-pay-by-transfer.md` and decision 0055.

## Out of scope
Payments (brick 2), messages (brick 3), promo codes, a group site, custom domains, extras and add-ons, several room types in one booking, children's ages and pricing beyond the type's occupancy, multiple languages, reviews on the page.

## Tests
- Service: restrictions (closed, closed to arrival, min stay floor and row), never past rooms left with an overbooking limit set, corporate-only plans hidden and refused, re-quote ignores client prices, idempotent Confirm, manage token isolation, cancel only while free, cross-organization and property scoping.
- Concurrency: the site and the desk book the last room at once; one wins, the other gets the sold-out answer.
- e2e (desktop and phone): book on the demo site and see it on the tape chart; sold-out and restriction messages; settings turn the site on and change a room text. Accessibility lines for the public pages and the settings page, light and dark.
- Budget: the public bundle gets its own entry in `apps/web/bundle-budget.json`.

## Demo seed
Kora Victoria Island and Kora Ikeja have the site on (`kora-victoria-island`, `kora-ikeja`) with a cover photo and texts per room type, BAR and Bed & breakfast on the site, and one site booking on Victoria Island (Ada Okafor, 2 nights, arrival in the week after the seed's business date).
