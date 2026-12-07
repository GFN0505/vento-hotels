# Take orders and send

- **Status:** built (Stage 3 brick 2)
- **Stage:** 3
- **Module:** Restaurant & Bar POS
- **Walkthroughs:** `waiter-dinner-service.md` steps 1–3 and 7 (orders and Send, online and offline; printing and the kitchen display are brick 3)
- **Screens:** #11 `POSTables`, `POSTablesBefore`, `POSTablesAfter`, `POSOrder`, `POSOrderBefore`, `POSOrderAfter`, `POSSwitch`; #22 `LockPOS`, `LockPOSIdle`, `LockPOSDark`
- **Decisions:** Stage 3 plan ⚑ 1 and ⚑ 2 (owner, 7 Dec 2026). ⚑ 9 applied as recommended to what this brick shows (no quick sale or bar tabs without a table, no room service outlet, no courses or "fire", no open checks on the lock screen). Decisions 0009 and 0024 (offline outbox), 0022 (shared devices, PIN, 90-second idle lock), 0021 (`restaurant_pos` switch).

## Problem
A waiter at Calabash writes orders on a pad, walks them to the kitchen and the bar, and the cashier rebuilds the bill from memory. Orders get lost, the kitchen can't read the note, and when the power goes nobody knows what table 4 already ordered.

## Persona and job
Emeka Nwosu, waiter, on the shared Calabash tablet (POS-VI-03) during dinner: sign in with his PIN, see which tables are free, take a table's order by seat, and send it to the kitchen and bar, even with the internet down. Halima (cashier) and Femi (F&B manager) can do the same on any POS tablet.

## Success looks like
- From the lock screen to a sent order of 6 items is under 60 seconds for a trained waiter.
- Adding an item without options is one tap; with options it's the item, the choices, Add.
- Nothing taken on the tablet is lost through a power or internet cut: it syncs once, in order, with no duplicates.

## User flow
1. **Lock screen** (`LockPOS`): the tablet shows its outlet ("Calabash restaurant · Kora Victoria Island · POS-VI-03"), the time and business date, and "Tap your name". Emeka taps his name and enters his PIN (offline against the cached hash). After 90 seconds without a touch it locks again (`LockPOSIdle`: "Emeka was signed out. No touches for 90 seconds at 19:52. His open checks are safe and stay with him.").
2. **Table map** (`POSTables`): tables grouped by area (Main hall, Terrace, Private room). Free tables are neutral with their seats ("Free · 4"); tables with an open check are blue with covers, minutes since opened and the running total ("3 · 9 min · ₦74,000"); a table open more than 25 minutes with nothing sent is amber ("Waiting over 25 min"). A legend counts Free, Seated and Waiting. Selecting a seated table shows its check on the right (server, opened at, lines, total) with **Open order**.
3. **Open a check:** tapping a free table asks for covers (1–20, default the table's seats) and opens the check. Tapping a seated table opens its check.
4. **Order** (`POSOrder`): categories across the top, items as tiles with their outlet price; 86'd items show "Sold out" and can't be added. Find item searches by name. Covers −/+ at the top. A seat selector (Seat 1…covers, or Shared) applies to the next lines added.
5. **Item with options:** a sheet with each modifier group ("Side · pick 1", "Preparation · pick any"), required groups marked, each choice with its price ("Fried plantain +₦3,000"), a note for the kitchen (up to 60 characters, "Prints in bold on the kitchen ticket"), quantity, and **Add · ₦27,000**.
6. **The check** on the right: "New · not sent" lines first (quantity, name, seat, modifiers and note indented, line total), then "Sent 19:07" lines. Totals: at an all-in outlet "Total · includes taxes and service charge"; at an exclusive outlet "Subtotal · taxes and service charge are added to the bill".
7. **Remove an unsent line:** tap it, **Void**, pick a reason (Wrong item entered, Guest changed mind, Other with text). It's gone from the check, kept in the record.
8. **Send:** "Send 6 to kitchen" sends every new line. Lines turn "Sent 19:07"; one ticket is created per station (KITCHEN-1, GRILL-1, BAR-2). The kitchen display and printing come in brick 3.
9. **Switch** (`POSSwitch`): the header shows the person; Switch lists the people on this tablet's lock screen and **Lock tablet**. A POS tablet opens at its home outlet; a menu in the header switches to another outlet of the same hotel (POS-VI-05 at the Pool bar can open Calabash table 9).
10. **Offline:** the banner "Offline — changes will sync when you're back online" and the sync count. Open, add, covers, void unsent and Send all work and queue; sent lines say "Sent 20:34 · saved on this device".

## Acceptance criteria
- [ ] Only the `restaurant_pos` switch on shows the POS. A tablet with no home outlet asks "Choose this tablet's outlet" (from the hotel's live outlets) for someone with `pos.setup`; others see "This tablet isn't set up for an outlet yet. Ask your F&B manager."
- [ ] A check is created on the tablet with a client UUID v7 and works before the server has seen it. `pos.check.open` with the same id twice creates one check.
- [ ] Lines are priced by the server from the current menu (outlet price + chosen options); the tablet's figure is a preview from its saved menu. Prices are NGN, `numeric(14,2)`, decimal helpers only.
- [ ] Required groups need a choice; "pick 1" takes one choice; choices must belong to the item; the note is ≤ 60 characters; quantity 1–50.
- [ ] An item not sold at the check's outlet, archived, or from another hotel is refused. Available off is enforced on the tablet only (a tablet offline may not know yet); the kitchen sees the ticket.
- [ ] Send turns every new line `sent` and creates one ticket per station with a per-hotel ticket number; sending with nothing new does nothing. A line keeps its station at the moment it was sent.
- [ ] Void unsent needs a reason, works only on `new` lines (a sent line: "This item is with the kitchen. Voiding it needs a manager — coming soon."), is audited and is not an exception.
- [ ] Covers 1–20; changing covers is audited.
- [ ] The table map and check refresh every 15 seconds online and immediately after this tablet's own commands.
- [ ] Two checks on one table (two tablets offline) are both kept; the map shows "2 checks" and the most recent one first. Merging is brick 5.
- [ ] A check stays with the person who opened it ("Emeka's check"); anyone with `pos.order` at the outlet can add to it, and each line records who added it. Transfer to another server waits until a pilot asks.

## Rules and validations
### Organization isolation
- Every query filters by the organization from the session; another group's member gets "not found" for Kora's checks even with their ids (tested).

### Property scoping
- A check belongs to a hotel and an outlet; its table, items and stations must be that hotel's (composite keys and service checks). A member limited to Abuja can't read or write Victoria Island's checks (tested).

### Permissions, limits and approvals
- New row `pos.order` (take orders: open checks, add lines, covers, Send): waiter, cashier, F&B manager, GM, owner, group admin. Works in a PIN session. `pos.order` joins `POS_MENU_READERS`.
- Void before send uses the existing row `pos.void_before_send` (cashier, waiter, F&B manager, GM) and needs a reason. Not an approval, not an exception.
- Choosing a tablet's home outlet needs `pos.setup` (personal sign-in). Switching outlet on the tablet is `pos.order`.
- Refusal: "Only waiters, cashiers and F&B managers take orders. Ask your F&B manager."

### Audit events
- `pos_check.opened` (outlet, table, covers, check number), `.covers_changed` (before/after), `.lines_added` (lines with prices), `.sent` (tickets by station with their lines), `.line_voided` (line, reason, before). `pos_device.outlet_set`. Each with the hotel, business date, person and device.

### Leakage exceptions
- None in this brick. Voids after send and comps are brick 4.

### Offline behaviour
- `pos.check.open`, `pos.check.addLines`, `pos.check.setCovers`, `pos.check.send`, `pos.check.voidUnsent` are on the offline allow-list, go through the outbox with client ids and idempotency keys, and each has a line in the sync queue's `KIND_NAMES` ("Open check", "Add items", "Change covers", "Send to kitchen", "Remove item").
- The tablet keeps the outlet's tables, its open checks and the menu (`pos.menu`) as saved queries, and applies its own queued commands on top so the map and check show them.
- At sync the server re-checks everything (permission, outlet, items, options). A refused command goes to the sync queue's Needs attention with the server's message. Lines sync in the order they were taken; a Send queued after its lines sends them.
- Choosing a home outlet needs a connection.

### Business date
- A check stores the hotel's business date when it's opened (an offline check that syncs after night audit gets the current business date, as folio postings do).

### Tax lines
- None written. Totals on the tablet are the line totals; at an all-in outlet they include taxes and service charge. Bills with their tax lines are brick 5.

### Foreign currency
- Not relevant: POS prices are NGN.

### Availability locking
- Not relevant (no rooms).

### Empty, error and edge cases
- No tables at the outlet: "Calabash has no tables yet. Ask your F&B manager to add them in Outlets and tables."
- Empty check: "Nothing on this check yet. Tap an item to add it."
- An item 86'd after it was added online: the line stays (the kitchen decides).
- Load error: "Couldn't load the tables. Nothing you did was lost. Try again in a moment."
- Limits: 200 lines per check; 50 open checks per table.

## Behind the scenes
- **Folio postings, ledger, night audit, jobs, notifications:** none.
- **Tables:** migration 0045: `pos_checks` (client UUID v7 id, outlet, table, number, covers, status `open`, server member, business date, opened at/by device), `pos_check_lines` (client id, check, seat, item, name, station, quantity, unit price, line total, note, status `new → sent → voided`, void reason, added by, sent at, ticket), `pos_check_line_modifiers` (option, name and price snapshot), `pos_tickets` (check, station, number, sent at/by, device), and `devices.home_outlet_id`. Statuses beyond `open` (`billed`, `paid`, `posted_to_room`) come with bricks 5 and 6.

## UI copy
From the design board, with all-in totals instead of "Subtotal · excl. taxes" and seat numbers on lines. Plus: "Covers for table 4", "Open table", "Send 6 to kitchen", "Sent 19:07", "Sent 20:34 · saved on this device", "Remove Asun? Why?", "Asun removed", "Sold out", "Choose this tablet's outlet", "Switch outlet".

## Demo seed
POS-VI-03 (Calabash tablet, exists) gets Calabash as its home outlet. New devices **POS-VI-04** (Calabash cashier station, home Calabash) and **POS-VI-05** (Pool bar tablet, home Pool bar), same hotel, kind `pos`. No checks are seeded (the journey test creates table 4 and table 12). No new people.

## Design changes
Recorded in `docs/design/CHANGES.md`: all-in totals; no Quick sale, Room service, Merge tables, Transfer table, Comp, Discount or Pay in this brick (later bricks or ⚑ 9); no open-check counts on the lock screen (⚑ 9); no "Bill printed" table state until brick 5.

## As built (tightened where the code needed it)
- **Where:** Restaurant & bar › **Orders** at `/pos`, full screen (no sidebar or top bar). A POS PIN sign-in opens there; Restaurant & bar opens there for anyone with `pos.order` on a tablet or without `pos.setup` (who gets an Orders tab beside Menu). Lazy-loaded.
- **Procedures:** `pos.thisDevice`, `pos.setHomeOutlet` (from the browser's device cookie), `pos.floor` (an outlet's tables with its open checks and their lines), and `pos.check.get`, `.open`, `.addLines`, `.setCovers`, `.send`, `.voidUnsent`. Idempotency: the check's id, each line's id, and every Send's key recorded in `pos_check_sends` (even a Send that found nothing new, so a replay never sends lines added later); covers and void are naturally repeatable. A line id reused for something else is `IDEMPOTENCY_CONFLICT`.
- **Any outlet of the tablet's hotel:** a tablet may open and add to checks at any outlet of its hotel, not only its home outlet (Switch outlet: POS-VI-05 at the Pool bar opens Calabash table 9); the check and each line record the device.
- **Same item tapped again** stays a separate line (one tap, one line): merging taps into one line's quantity would need a quantity-change command that replays safely offline, left for a later brick.
- **A browser that isn't a tablet** (a personal sign-in on a laptop or phone) picks the outlet itself ("Choose an outlet") and remembers it; only a registered `pos` device has a home outlet.
- **Lock screen:** names the outlet and the business date. PIN sign-in itself still needs a connection (offline PIN against a cached hash is not built yet). After an idle lock on a POS tablet: "Emeka was signed out. No touches for 90 seconds at 19:52. Open checks are safe and stay with Emeka." Switch lists the people of the lock screen; tapping one locks the tablet and opens their PIN pad.
- **One tap, one line:** an item without options is one line per tap, so table 4's order is "Send 8 to kitchen" (Jollof twice, Star lager three times). The button counts new lines.
- **Covers** wait 0.7 seconds for more taps, so 2 → 5 is one change on the record.
- **Saved on the tablet:** the menu, the table map and the tablet's outlet are saved queries and stay through a PIN lock (no guest data), so the next waiter sells through a power cut. Commands always go through the outbox, online too; a refused one goes to the sync queue's Needs attention.
- **Errors:** "Pick a side for Grilled tilapia." (a required group), "Pick one side for …", "That choice isn't on … Refresh.", "Hennessy VS isn't sold at Calabash restaurant." (also for an archived item).

## Out of scope
Kitchen display and printing (brick 3), voids after send and comps (brick 4), bills, splits, merges and payments (brick 5), post to room (brick 6), transferring a check to another server, courses and fire timing, discounts, quick sale.

## Open questions
None.
