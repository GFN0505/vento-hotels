# Kitchen display and tickets

- **Status:** built (Stage 3 brick 3)
- **Stage:** 3
- **Module:** Restaurant & Bar POS
- **Walkthroughs:** `waiter-dinner-service.md` step 3 (tickets per station) and step 7 (Send offline)
- **Screens:** #11 `KDS`; #21 `KitchenTicket`
- **Decisions:** Stage 3 plan ⚑ 3, decided by the owner on 7 Dec 2026 as recommended. Decisions 0009 and 0024 (offline outbox), 0022 (shared devices), 0021 (`restaurant_pos` switch).

## Problem
Send (brick 2) makes one ticket per station, but nobody in the kitchen sees it. A browser can't pick one of three network printers, and a print bridge is still an open question.

## Story
As the cook at the Calabash pass, I see every KITCHEN-1 and GRILL-1 ticket on a screen within 2 seconds of Send, with how long it has waited, and I tap **Bump** when it goes out. When the internet is down, the waiter's tablet prints the ticket itself so the order still reaches me.

## Acceptance criteria
- [ ] A **kitchen display** is a device of kind `kitchen_display`, registered in Settings › Devices on the screen itself (manager, personal sign-in) with **the stations it shows** (at least one live station of its hotel) and **Print tickets as they arrive** (off by default). Audited (`device.registered` with the stations).
- [ ] `/kitchen` opens full screen with no sign-in or PIN: the browser's device cookie is the only key. Another browser sees "This screen isn't a kitchen display yet" with what to do; a removed display sees that it was removed. A signed-out kitchen display opening Vento goes to `/kitchen`, not the lock screen.
- [ ] It shows its stations' tickets not bumped yet, oldest first (up to 60): table and covers, station, outlet, server, a timer since Send (amber from 10 minutes, rose from 15, with the time as text), each line as "2 × Jollof rice with chicken" with seat, choices and the kitchen note in large text, and **no prices**. "All day" counts each item waiting (wide screens). It asks every 1.5 seconds (short polling: one cheap indexed query, works through every proxy and on any TV browser, no long-lived connections to keep alive; SSE would save little at 1.5 s).
- [ ] **Bump** removes the ticket from the display. Anyone at the pass can bump. It is audited as `pos_ticket.bumped` with the display as actor and device; a second Bump of the same ticket changes nothing and writes nothing.
- [ ] A display only reads and bumps its own stations' tickets at its own hotel and group (another display or group gets "not found"). No money actions.
- [ ] **Print**: each ticket can be printed on the display's printer (80mm, design #21, no prices). With **Print tickets as they arrive** on, each new ticket arriving while the display is open prints once, unless it was already printed or was sent offline. Each first print is audited (`pos_ticket.printed`, `original`); a tapped Print of a ticket printed before is a `reprint`; an auto-print or a retry of an already printed ticket writes nothing. The switch is on the display header and audited (`device.printing_changed`).
- [ ] **Offline Send** (⚑ 3 c): the tablet prints the tickets per station from its own copy of the check and shows them on screen: "Kitchen tickets printed here · You're offline, so the kitchen display gets this order when you're back online. If nothing came out of the printer, take these tickets to the kitchen." with **Print again**. Each print queues a `print.ticket` command after the Send (sync queue: "Kitchen ticket printed"). Once synced, the display shows those tickets with **Printed offline**. A replay marks nothing twice.
- [ ] Works light and dark, and at 375px (one column of tickets).

## Rules
- **Isolation and scoping:** every display read and write filters by the device's organization, hotel and stations; `print.ticket` uses the check's hotel under the member's access (`pos.order`, PIN session, offline).
- **Audit:** `pos_ticket.bumped`, `pos_ticket.printed` (by `kitchen_display` or `tablet_offline`), `device.printing_changed`, each with the device; the tablet's with the waiter.
- **Business date:** the hotel's, on each event.
- **Not built (⚑ 3 d and lean scope):** print bridge, LAN relay, choosing among network printers, Recall last bumped and Mark item sold out (design), VOID tickets (brick 4), changing a display's stations after registration (revoke and register again).

## Copy
"Kitchen", "{n} open", "Print tickets as they arrive", "Bump", "Print", "Printed offline", "No tickets. New orders show here as soon as they're sent.", "No connection. Tickets as of 19:44; new ones show when it's back.", "Couldn't bump table 7. Check the connection and try again.", "Stations it shows", "Choose the stations it shows", "Open kitchen display".

## Demo seed
**KDS-VI-01** at Kora Victoria Island shows KITCHEN-1 and GRILL-1 (plan's demo world; BAR-2 prints at the Pool bar, so there is no display for it). Emeka sent Calabash tables 7, 8 (Grilled tilapia with Fried plantain and Extra pepper, "No bones for the child") and 14 from POS-VI-03 earlier in the evening; table 14 was printed by the tablet offline. The seeded display's secret is thrown away like every seeded device: the owner registers a browser as a kitchen display to try it.

## As built
- **Where:** `/kitchen` (`routes/kitchen.tsx`, lazy, its own `kitchen.css`, nothing added to the first page). Procedures `kitchen.board`, `.bump`, `.printed`, `.setPrinting` are public and find the display from the device cookie (`apps/api/src/pos/kitchen.ts`); `print.ticket` is a normal signed-in procedure. Registration takes `stationIds` and `printsTickets` (`devices.register`).
- **Migration 0047:** `kitchen_display_stations` (device, station through the hotel's composite key), `devices.prints_tickets`, and on `pos_tickets`: `printed_at`, `printed_offline`, `bumped_at`, `bumped_by_device_id`, with a partial index of a station's tickets not bumped.
- **Printing:** the browser's print dialog unless the device is set up for kiosk printing; the app can't tell whether paper came out, so the offline tablet keeps the ticket on screen. Auto-print skips tickets that reach the display more than 2 minutes after they were sent (an offline Send, already printed by its tablet).
- **Timers** use the server's clock from each answer, so a display with a wrong clock still shows the right minutes.
- **Offline display:** keeps the last tickets on screen with the banner; Bump needs a connection.
- **No PIN on a display:** its lock screen answers `kitchen_display` and lists nobody, and PIN sign-in on it is refused ("You can't sign in on this device").
- **Rate limits** are per display (its hashed device cookie), so many displays behind one hotel address never share one; a request without a cookie is limited by its address.
- **Look:** dark by default at `/kitchen` unless a theme was chosen on that browser; the timer adds "Over 10 min" / "Over 15 min" and a spoken label, with a three-swatch legend on wide screens; a new ticket is outlined and marked "New" for 3 seconds (motion only without reduced-motion) and announced ("New ticket: Table 7"); items and choices grow with the screen; the note is "NOTE: …" in capitals; Print sits small in the ticket head and Bump fills the bottom. On wide screens the header and All day stay put and the tickets scroll.
- **Offline ticket:** says "Not yet numbered (offline)" instead of a ticket number, in the hotel's time zone.
