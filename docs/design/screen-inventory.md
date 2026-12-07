# Screen inventory

Every screen and working dialog the product needs, checked against `claude-design-prompt.md` (46 screens in six rounds).

**Design status (25 Nov 2026):** all 46 screens are designed in Claude Design, with dark, 390px and loading/empty/error/offline variants. The export is in `export/`. Rows marked `pattern` have no board of their own and are built from the design system. Keep this up to date as screens are designed, built or changed.

**Status:** `designed #n` = screen n in the design prompt · `partial #n` = covered in part · `missing` = not in the prompt yet · `pattern` = built from the design system without its own design.
**Stage** follows the release plan in `docs/PRODUCT.md`.

## 0. Foundation, settings and admin
Covered by round 4 of the design prompt (screens 24–29).

| Screen | Status | Stage | Notes |
|---|---|---|---|
| Sign in, 2FA, forgot password, accept invite | designed #24 · **sign in, forgot and reset password built (brick 7); accept invite built (brick 8); two-step code at sign-in built (brick 12)** | 0 | Includes "no property assigned" and "device not registered" states. Both built: "device not registered" on the lock screen (brick 10), "no property assigned" on Home (brick 7) |
| Shared-device PIN sign-in, approval prompt | designed #22 · **PIN sign-in and lock screen built (brick 10)** · **approval prompt built (Stage 1 brick 5, over-limit discounts on New reservation)** | 0 | Offline PIN sign-in ships with the outbox (decision 0024); approvals need a connection |
| Onboarding and setup checklist | designed #19 · **first steps and Home checklist built (bricks 7, 13)** | 0 | Built: create account, confirm email, group + company + first hotel; Home's "Finish setting up" with the Stage 0 steps, **Set up rooms** (Stage 1 brick 1) and **Set up taxes and payments** (Stage 1 brick 3). **Set rates** (Stage 1 brick 2) opens the hotel's Rate plans; #19's first-rate step is the empty Rate plans page. The first booking step comes with its brick |
| Properties list and property settings | designed #25 · **built (hotels and companies)** | 0 | Settings › Hotels: list (All hotels), hotel settings, add, archive and restore; logo, address, time zone, check-in/out times, business date, owning company. No night audit time setting: night audit opens from 23:00 (brick 13); the current business date line reads "Rolled by night audit at 01:01 · Ibrahim Musa" |
| Entities and departments | designed #25 · **built (hotels and companies)** as Companies | 0 | RC number, TIN, VAT status, hotels owned, archive and restore; **Invoice numbers (prefix and first number, fixed after the first invoice) built (Stage 1 brick 12)**. Departments and the Ledger column wait for Stage 5 |
| Members and roles | designed #25 · **built (brick 8)** | 0 | Invite, assign roles, limit to properties. Follows the hotel switch (one hotel: its people, whole-group people marked; All hotels: everyone). PIN-only staff, 2FA and entity limits still to build |
| **Permissions matrix and limits editor** | designed #26 · **built (brick 8)** | 0 | Roles × actions grid with limits; owner only; every change audited. Group-wide: the same with any hotel chosen, marked "Whole group". Effective dates, approvers and export still to build |
| Devices | designed #25 · **built (brick 10)** | 0 | Register, name, bind to property, revoke. Follows the hotel switch (one hotel: its devices; All hotels: every device with its hotel) |
| **Audit log viewer** | designed #28 | 0 | Filter by staff, action, property, date; before/after diff; also a drawer on every record. **Drawer on a room built (Stage 1 brick 1)** |
| Notifications centre | designed #29 · **built (Stage 1 brick 5: the bell for approvals; Stage 2 brick 6: alerts in the bell and `/notifications`)** | 0 | Bell menu (Mark all read, See all, Waiting for you, Alerts, Your requests) and the full list with All / Needs action and the read-only "What each role is alerted about" table. Alerts so far: night audit finished and stopped (GM, owner); room sent back registered for brick 4. Faults, skippers and the owner's notes come with bricks 7–9 |
| My profile and preferences | pattern · **account menu built (bricks 10–12)** | 0 | Password, 2FA, PIN reset, theme. Built in the account menu: set your staff PIN, two-step sign-in, Appearance (light, dark or system). A profile page (name, password) still to build |
| Global search results (beyond ⌘K) | pattern | 0 | |
| Error pages: 404, no access, offline first load, session expired | designed #24 · **offline banner and offline reopen built (brick 16)** | 0 | Built: the app reopens offline with what was saved and an offline banner; 404 built earlier. A first visit with no connection still shows the browser's own page |
| Mobile "More" menu per role | partial (global patterns) | 0 | |
| Sync queue and conflict resolution | designed #36 · **built (Stage 2 brick 5)** | 0 | `/sync`, from the top bar's connection chip (count, amber when something needs you) and the offline banner's See what's waiting: Waiting to sync and Needs you figures, Needs you cards in Vento's words (Changed meanwhile → OK; refused → Retry, Discard…; check-in → Open check-in, Discard…), the discard confirm, Waiting to sync · nothing to do, others' changes counted on a shared device, loading, empty and offline states, phone. The design's server-side resolutions (give the online guest another room, post to a new folio, city ledger, use Grace's change) are post-go-live |

## 1. Reservations & front desk
| Screen | Status | Stage | Notes |
|---|---|---|---|
| Property GM home | designed #2 · **shape built (brick 15); real figures for front desk and GM (Stage 1 close-out)** | 1 | Built: Home for one hotel, shaped by role (GM, front desk, housekeeping, restaurant, finance and the rest): quick actions, the hotel, Needs attention. Front desk sees Arrivals, Departures, In house, Rooms left tonight and Your shift (`home.desk`); GM, owner and group admin on one hotel see Arrivals, Departures, Occupancy tonight, Night audit, Approvals waiting and Exceptions yesterday (`home.hotel`), each opening its screen, with the business date and "as of" time. Stage 2 brick 13 (spec stage-2-housekeeping-homes.md): the GM's Home adds Discrepancies open and Urgent work orders (`home.hotel`) and both join Needs attention; the housekeeping supervisor sees rooms for today's arrivals (ready and not), dirty, inspections due, out of order, a small room grid by floor and attendants' progress from the board's read; the room attendant a ring and the Next room card from My rooms' read (she opens on it on the housekeeping phone); maintenance urgent work orders oldest first, open, out of order, done today and diesel from the maintenance board and Assets & power. Other roles' figures still say which module brings them. Arrivals list, house status, VIPs and staff on duty come later (spec stage-1-home-figures.md) |
| Tape chart | designed #3 · **built (Stage 1 bricks 7–8)** | 1 | Confirmed stays, the Unassigned lane, out of order, room status, assign and move by drag or dialog, drag to extend, book from a cell, keyboard; phone day list. **In-house bars (blue), the earlier rooms of a guest who moved, Check in and Print card on the bar card (brick 8)**; checked-out and tentative bars with bricks 10 and 14 |
| New reservation | designed #4 · **built (Stage 1 brick 4, one room)** | 1 | Four steps (Dates & guests · Room & rate · Guest · Review & book) in a side sheet with the summary beside them; rooms left per night, plans with excl./incl. taxes, Change rate with a reason, guest search, Copy confirmation on the result. Approvals built (brick 5: Ask for approval on Review, PIN here or the inbox, Continue booking); **the corporate row built (brick 12: pick a corporate account, its negotiated plans first, Review's "Bill to", guarantee Company)**; Add another room (brick 14) comes later |
| Reservation detail | designed #5 · **built (Stage 1 bricks 4–6)** | 1 | Summary, rate per night with tax lines in force each night, guest, guarantee and deposit, activity, Copy confirmation (Copy cancellation once ended) and the audit trail (`AuditOnReservation`); **Modify (M), Cancel and More → Mark no-show built (brick 6)**, with the cancelled / no-show banner and the Penalty card. **Room move built (brick 7)**; **Check in, the Registration card (masked numbers, Reveal and View ID photo for GMs and owners, Add ID photo, Print registration card) and More → Reverse check-in built (brick 8)**; folios and messages come with brick 10 and Stage 4 |
| Check-in and walk-in | designed #6 · **built (Stage 1 brick 8)** | 1 | Check-in sheet: Verify ID (camera photo or scan with a local preview), Registration (with the foreign national section), Room (ready first). Walk-in page: Room type · Rate · Guest with the ID photo, the total and Check in to 302. Deposit and payment with brick 10, key after v1. Brick 13b adds the **Stay covered** block (pattern in the design-system skill; no new screen): the aside's cover, Take ₦… as the Room step's primary until covered, Ask to confirm, Ask for Pay later with the approval prompt (#22) or inbox (#29); the walk-in's "₦… not covered yet" and Check in to 302 · Pay later approved; the Modify footer's and the extend popover's cover line |
| Folio and check-out | designed #7 · built (Stage 1 brick 10) · **settle to company built (brick 12)** | 1 | Folio A · Guest and Folio B · payer, postings gross incl. taxes with Includes, void, move, take payment, check-out sheet. Brick 12: Folio B as a company folio with the credit line and meter, **Folio B pays** routing (Room nights · Everything · Nothing), the Settle step's **Settle to Acme Energy Ltd** (preselected, LPO number, over-limit reason and approval), Print invoice, Settle from the folio for a cancelled or no-show stay, reverse check-out voids the invoice |
| **Front desk working lists**: arrivals, departures, in-house | designed #30 · **built (Stage 1 brick 8)** | 1 | Arrivals (to come, Checked in today), Departures, In house, the Tonight strip, search, pills, keyboard, Print list, Pick a hotel with figures, cards on phones, offline. Bulk and group check-in with brick 14, balances with brick 10 ("+ ₦390,000.00 to Acme" company balances with brick 12). Stage 2 brick 10: a **Late charges · 1** card on Departures (minibar after a folio closed) with **Resolve** (Collected at the desk / Written off, a note); no design, built from the list's card pattern |
| Reservations list and search | pattern · **built (Stage 1 brick 4)** | 1 | Upcoming / Booked today / All, search, filter pills, Hotel column under All hotels, cards on phones. Bulk actions, columns and export come later |
| **Group reservation and rooming list** | designed #32 · **built (Stage 1 brick 14)** | 1 | Built: New group booking, the group page (rooming list with Unnamed, rooms and rates, master folio), Add names by paste, name one room, cancel or no-show one room, Settle master folio. Group blocks (pick-up, release), Add rooms, upload and organiser link, print rooming list and group check-in (FDGroupCheckIn) later |
| Modify / cancel reservation (with penalty) | designed #31 · **built (Stage 1 brick 6)** | 1 | Modify: dates, room type, guests, Change rate, new nights at today's rate, late-change penalty. Cancel: policy, penalty, nights released, reason, Waive the penalty (direct or with a manager's approval). Mark no-show is its variant. No refund line until brick 10 |
| Room move | designed #31 · **built (Stage 1 bricks 7–8)** | 1 | Dialog: ready rooms, other types with the price difference, Charge / Keep rate with approval, reason, Remove room; **in house (brick 8): from tonight, reason required, the old room set dirty** |
| Post charge, take payment, refund, transfer to another folio | built (Stage 1 brick 10) | 1 | Dialogs on the folio; payment shows method, reference, FX; transfer is Move to Folio B. **Brick 11b: Take payment's Paystack step (fee lines, Show account with the one-time account and countdown, Show QR with the card QR, waiting / paid / expired / stopped / failed, the demo box locally), the folio's Paystack waiting card, the payment row's Confirmed by Paystack badge with the fee note (patterns, ui-designer to check)** |
| Deposits held | built (Stage 1 brick 10) | 1 | List of deposits not yet applied, with ageing; Apply removed, export with brick 15. Paystack deposits read "Paystack transfer" (brick 11b); checked-out credit from a late Paystack payment under Needs a decision |
| Cashier shift open and close (blind count) | built (Stage 1 brick 9: drawers, open with hand-over, blind count, close with approval and safe drop; phone) | 1 | My shift, Shifts list and sheet, Cash drawers card on Settings › Payments. **Brick 13: Close for {name} (another person's shift, with a reason) from the shift sheet and the night audit checks; "Closed by … · reason" on My shift history** |
| Night audit wizard | designed #15 · **built (Stage 1 brick 13)** | 1 | Front office › Night audit (`/night-audit`, ⌘K): checks with fix links (Check out or extend, Close for {name}), no-shows with Mark {n} as no-show, posting preview with the guest/company split, one Run with a confirm, progress from the server, interrupted and Resume, done with figures, Last night card, Earlier closes, the A4 night audit summary print, Pick a hotel under All hotels, phone, loading, error and offline states. Room discrepancies (Stage 2), open POS bills (Stage 3) and unsynced devices join later |
| Room types and rooms (ongoing management) | designed #33 · **built (Stage 1 brick 1)** | 1 | Rates & channels › Rooms: room types (reorder, edit, remove, restore), rooms table with search, quick views, type and floor filters and bulk change type / remove, room and room type sheets, "Add rooms by floor" builder (OnbRooms) as the empty page and a sheet, reason dialog after go-live. Base rate column built with rate plans (brick 2); Sold on and out-of-order dates come with their bricks. Audit trail on a room (`AuditOnRoom`) built as a sheet from the room; ⌘K entries come with the search brick |
| **Rate plans list and editor** | designed #33 · **built (Stage 1 brick 2)** | 1 | Rates & channels › Rate plans: the list (reorder, Active / Archived, corporate-only and incl. taxes badges, who follows each plan, "isn't priced on any plan" with Add to Best available), "Your first rate" (#19, OnbRate) as the empty page, and the editor as a page (own or derived prices with live preview, room types with weekday and Fri–Sat prices, meal plan and allocation, cancellation, deposit, min stay, extra adult, who can book it, prices-include-taxes under More options, Duplicate, archive / restore / delete for good, Change history). Read-only for the front desk and offline. **Guest pays per night** (#19 first-rate table and aside, #33 derived-plan preview) built with reservations (brick 4) |
| Guest register export | designed #35 · **built (brick 15)** | 1 | For authorities; foreign nationals section. Built: Reports › Guest register, a reason before every print or download, recorded; ID numbers masked |

## 2. Booking engine & channel manager
| Screen | Status | Stage | Notes |
|---|---|---|---|
| Rates and restrictions grid, channel status | designed #8 · **Rates tab built (Stage 1 brick 2) as the Rate calendar, Rooms left added (brick 9b)** | 4 | Rates tab built in Stage 1 brick 2; Rooms left per type per night in brick 9b (read-only, the tape chart's Available figure, 0 red and 1–2 amber); Channels and Parity in Stage 4: 14 or 30 nights, inline cell edit, Change dates sheet, season bands, MIN / CTA / Closed tags, one room type at a time on phones |
| Booking engine (public) | designed #9 | 4 | |
| Booking engine settings | pattern | 4 | Photos, descriptions, policies, payment options, colours |
| Promo codes | pattern | 4 | |
| Channel mapping and sync log | partial #8 | 4 | Will change with the provider |
| **Overbooking / OTA conflict alert** | designed #40 | 4 | What happened, rooms short, options (move, upgrade, walk to partner hotel) |

## 3. Guests & sales
| Screen | Status | Stage | Notes |
|---|---|---|---|
| Guest profile, corporates, group blocks, events | designed #10 · **corporates built (Stage 1 brick 12)** | 4 | Corporate accounts built in Stage 1 (row below); guest profiles, group blocks and events in Stage 4 |
| Guest list and **merge duplicates** | designed #41 · partly built (data import) | 4 | Duplicates are certain after import. Brick 17: the guests import shows each row matching a profile by phone or email (skipped) or by name only ("Check"); the merge itself comes with the guest list |
| Corporate account detail and statement | designed #10, #21 · **built (Stage 1 brick 12)** | 1 | `/corporate`: the account list with credit meters, segments (All, Owes, Over limit, Archived), ageing columns under All hotels, cards on phones; the account page (Balance, Credit limit, Past terms, Room nights this year, Negotiated rates with Add a rate, Ageing, Contact, Invoices, Payments received, the company control); account sheet, Credit and terms, the statement PDF (#21). Front desk sees names, rates and a credit status without figures. Moves under Guests & sales in Stage 4 |
| Travel agents and commissions | pattern | 4 | |
| Event booking flow (enquiry → definite) and spaces setup | partial #10 | 4 | |
| **Guest requests queue (staff side)** | designed #37 | 4 | Where guest-app requests land: assign, done, response time |
| Message templates and message log | designed #43 | 4 | WhatsApp templates need provider approval |

## 4. Restaurant & bar POS
| Screen | Status | Stage | Notes |
|---|---|---|---|
| POS on tablet, kitchen display | designed #11 | 3 | |
| **Menu management** | designed #38 · **built (Stage 3 brick 1)** | 3 | Restaurant & bar › **Menu** at `/restaurant/menu` (#38 `MenuSetup`, `MenuItems`, `MenuItemsM`, `MenuItemsDark`, `MenuEmpty`, `MenuError`, `MenuLoading`, `MenuOffline`, `MenuOfflineM`): the header line (outlets, items, price basis), pills All, Food, Beverage, 86'd with its count, Archived; items with a price per outlet, modifiers, tax category, station and Available (a switch, or 86'd with Bring back), cards on a phone; the item's name opens its sheet (name, category, station, tax category, a price per outlet, modifier groups and choices, Available, Archive); Categories (order, rename, archive); Restore under Archived. **Outlets and tables** at `/restaurant/outlets` (#38 `MenuOutlets`): one outlet's tables by area as tiles (Add table, a tile to edit or remove), the outlets (closes at, price basis, tables; Add outlet, Edit) and the stations. The design's Printers tab, Name on tickets, Duplicate, Recipe, Import menu and the free-placement floor plan come later (design/CHANGES.md) |
| Outlets, tables and printers setup | designed #38 | 3 | Table map editor |
| QR menu for guests | not designed · planned (Stage 3 brick 2b) | 3 | Public view-only menu per outlet at an unguessable link, and Print QR table cards from Outlets and tables. Ordering from the phone comes with the guest app |
| Room service orders (from guest app) | designed #37 | 3 | Probably a filter of the POS and kitchen display |
| POS shift close and outlet takings | partial #15 | 3 | |
| Open bills at closing | pattern | 3 | Feeds night audit checks |

## 5. Housekeeping & maintenance
| Screen | Status | Stage | Notes |
|---|---|---|---|
| Housekeeping board, attendant view | designed #12 · **board built (Stage 2 brick 1)** | 2 | Board at `/housekeeping`: rooms by floor with status, front office state (Stayover, Due out, Vacant · arrival), out of order and Rush; chips (All, Dirty, Clean not inspected, Inspected, Arrival today, Rush, Due out, Out of order); the room card (Mark clean / dirty, History); Select and mark in bulk; refreshes every 5 s; offline marks. **Brick 2:** Assign to in the selection bar, the attendant's name on tiles, the Unassigned chip and "Attendants on shift" (rooms, credits, floors, done; tap to show one attendant's rooms, `?attendant=`). **Brick 3:** My rooms at `/my-rooms` (#12 `HKAttendant`, `HKRoom`): the attendant's rooms in order, the room in progress on top with its timer, Start / Done / Do not disturb (offline through the outbox), "Guest may still be in", End shift; the room page with its checklist; tiles read "In progress · Blessing U.", "DND · …", "Done · …"; checklists in Settings › Housekeeping. `LockHK` is the lock screen of Stage 1 brick 10 (the phone opens on My rooms); `HKSwitch` is the account menu's Lock. The design's bottom bar (Report fault, Lost & found, Me), the room check card, minibar and lost and found come with bricks 7, 8, 10 and 11. **Brick 4:** Inspections at `/inspections` (#12 `HKInspect`): rooms done to inspect (an arrival first), Sent back and Inspected; the inspection with Pass / Fail per checklist item, a note once something fails, and one button ("Pass · 502 inspected" / "Send back to Blessing · 1 item"); **Inspect** on a done room's card; tiles read "Inspected · …" and "Sent back · …"; "2 sent back" in Attendants on shift; a room sent back tops My rooms with its notes and **Start again**. Print room sheets, Auto-assign and the side panel's discrepancy come with bricks 5–8 or after go-live. **Brick 10:** the room page's **Minibar used** card (#12 `HKRoom`) under the checklist for a room with a guest in house or checked out today: each item with − and +, the total and **Post ₦7,500.00 to room 502**, "Guest left today. Charge goes to the front desk to settle.", "Saved on this phone" while it waits, offline through the outbox. **Brick 11:** the room page's **Lost & found** button beside Report a fault (the Log a found item sheet with the room filled in, offline through the outbox) and a Lost & found card of what was found in the room today ("Saved on this phone" while it waits) |
| Maintenance and power log | designed #13 · **work orders built (Stage 2 brick 7)** · **power log built (Stage 2 brick 12)** | 2 | Work orders board at `/maintenance` (#13 `MaintBoard`) for maintenance and the GM: columns Open, Assigned, In progress, Resolved today (a status chip row on phones); chips All areas, Rooms, Public areas, Kitchen, Plant & power, Mine (`?area=`); "6 open · 2 urgent · 2 rooms out of order"; cards with Urgent, Occupied / Vacant, OOO to, reporter, assignee, number and age; refreshes every 5 s. The side panel: details, photo (60-second link), history; Assign to, Start, Resolve (note, cost, Back in service today), Reopen, Close; Put out of order through the Stage 1 dialog, linked. **Report a fault** sheet (#12 `HKRoom`) on the attendant's room page, the housekeeping board's room card and New work order (N): what, quick picks, what's wrong, Urgent, photo; through the outbox, offline too. A wrench on board tiles and the room card, front desk Arrivals and In house rows, and the tape chart's room label. The design's List view and the aside's "Move guest" come after go-live. **Assets & power** at `/maintenance/power` (#13 `MaintPower`, brick 12), a tab beside **Board** for maintenance, the GM and the owner: the header line "19–25 Nov 2026 · diesel at ₦1,150.00 per litre (last delivery)", four tiles (diesel per occupied room MTD against the target with **Change target** for the GM and owner, diesel used over 7 days in litres and naira, grid supply h/day against the 7 days before, tank level with about how many days), the last 7 business dates as the design's table (Date, Grid h, Generator h, Solar kWh, Diesel added L, Diesel used L, Cost, Occupied rooms, Per occupied room; day cards on phones, newest first), today's row "To now" until saved, the delivery line under it, and a **Generators** card (add, rename, tank size, archive). **Log today's readings** (and a row's Edit) opens the Log readings sheet: business date from today and 6 days back, the readings, price per litre and supplier with a delivery, tank dip, note; on phones through the outbox ("Saved on this phone"), on a computer online. The design's asset list and preventive schedule (Create WO, meters, next service) are not built (Stage 5) |
| **Discrepancy check (attendant's physical check)** | designed #39 · **built (Stage 2 brick 8)** | 2 | Room checks at `/room-checks` (#39 `RoomChecksPhone`, `HKRoomCheck`) for attendants and supervisors: the floors due at the current check time (Room checks · 2; due, late, Sent 10:05 · Blessing Udo, or Saved on this phone), "Room check due · floor 4" on My rooms; a floor's check (`?floor=4`): "Room check · floor 4 · 10:00", "7 of 12", Knock, look, and mark what you see, Occupied / Vacant per room (48 px radios), **Submit room check · 5 left**; through the outbox, offline too. Not built: the photo per room and the alert view (`RCAlert`): the checker is told only "Room check sent · 14 rooms · 1 difference" (spec). On **Leakage** (#20 `Leakage`, `LeakageResolve`): **Open room discrepancies** on top with Resolve and a reason sheet (the "What happened?" actions such as Check out 318 aren't built; lean). Housekeeping board: "10:00 room check not done · floor 4". Settings › Housekeeping: Room check times. Night audit: the check that holds Run with Resolve |
| Lost and found list | designed #39 · **built (Stage 2 brick 11)** | 2 | `/lost-and-found` (#39 `RCLost` on phones, `HKOffice`'s Lost and found card on desktop): "Kora Victoria Island · 14 items held", **Log a found item** (desktop **Log item**), chips Held / Due to dispose / Closed, phone cards ("403 · Housekeeping office, shelf B", "LF-0006 · Kept · 90 days left", "Guest contacted", "Due to dispose", "ID document · return or destroy", "Returned 24 Nov") and the desktop table (Ref, Item, Found, By, Status, Kept until), server-paginated; a row opens the item's side panel (photo, details, the guest and booking for people who manage items, history, and Guest contacted / Move / Returned / Dispose). The Log a found item sheet; "Lost and found · whole group" (days kept) in Settings › Housekeeping. Print labels, laundry and linen against par aren't built. |
| Laundry | designed #39 | 2 | Guest laundry charges and linen counts |
| Housekeeping settings | pattern · **room credits built (Stage 2 brick 2)** | 2 | Settings › Housekeeping: room credits per room type (0.5–5), per hotel, for supervisors and GMs. Checklists and check times come with bricks 3 and 8; brick 10 adds the **Minibar** card (items with their all-in price and Drink or Food, Add item, Edit, Remove item) |
| Asset detail and preventive schedule setup | partial #13 · **generators only (Stage 2 brick 12)** | 2 → 5 | Brick 12 keeps a hotel's generators as a minimal asset on Assets & power: name and tank size in litres, add, rename, change the tank, archive (plan ⚑ 2). The design's asset list (location, meter, next service, status, Create WO) and the preventive schedule come after go-live (Stage 5) |

## 6. Inventory & procurement
| Screen | Status | Stage | Notes |
|---|---|---|---|
| Inventory screens | designed #14 | 5 | |
| Items and suppliers | pattern | 5 | |
| Receiving on a phone | designed #44 | 5 | At the back gate: scan, count, photo of the delivery note |
| Recipe editor | partial #14 | 5 | |

## 7. Finance
| Screen | Status | Stage | Notes |
|---|---|---|---|
| Finance screens | designed #15 | 5 | |
| **Payment matching queue** | built (Stage 1 brick 11) | 1 | Cash › Matching: statement and terminal report import, automatic matching, suggestions, set aside, ageing; the Matching card on Settings › Payments. **Receive to city ledger (R) on Bank lines with "Suggested: City ledger · …", and receipts on Matched with Reverse receipt (brick 12)** |
| City ledger invoices and credit notes | designed #45, #21 · **invoices built (Stage 1 brick 12)** | 5 | Numbered A4 invoice (#21) issued at settlement, frozen, REPRINT and VOID marks, listed on the account page. The City ledger page (#15: group ageing, Send statements, Allocate), Receivables (#45), credit notes and the e-invoice reference and QR code are Stage 5 |
| Chart of accounts and manual journal | pattern | 5 | |
| Expenses, supplier bills and payments | designed #45 | 5 | |
| FX rates | pattern · **built (Stage 1 brick 3)** | 1 | Daily CBN rate with the typo check and replace-with-reason; market rates with brick 10 |
| Budgets | designed #45 | 6 | By property, department and month |
| Tax and charges configuration | designed #27 · **built (Stage 1 brick 3)** | 0 | VAT, consumption tax by state, service charge, effective dates, To verify and Mark verified, How a bill adds up |
| Payment methods, bank accounts, POS terminals | designed #27 · **built (Stage 1 brick 3)** | 1 | On/off methods, foreign cash, guest transfer account, terminals; ledger columns in Stage 5. **Brick 11b: the Paystack card (not connected, connected, test mode, webhook URL, fee rates) and its sheet (connect, connect demo, change key, settings, add fee rate), pattern from the Bank accounts card** |
| Tax remittances | pattern | 5 | |
| Period close | pattern | 5 | |
| **Approvals inbox** | designed #29 · **built (Stage 1 brick 5: discounts, `/approvals`)** | 1 | One place for over-limit requests; refunds, POs and payroll with their bricks |

## 8. HR & payroll
| Screen | Status | Stage | Notes |
|---|---|---|---|
| HR and payroll | designed #16 | 5 | |
| Employee profile | pattern | 5 | |
| Clock in / out on shared device | designed #44 | 5 | Same PIN pad as #22 |
| Leave request and approval | pattern | 5 | |
| Service charge distribution | partial #16 | 5 | |
| Payroll settings (statutory rates) | pattern | 5 | Configuration with effective dates |

## 9. Guest app
| Screen | Status | Stage | Notes |
|---|---|---|---|
| Guest app | designed #17 | 4 | |
| Sign in by booking link, expired link | pattern | 4 | |
| Review request and thank-you | partial #17 | 4 | |

## 10. Executive analytics and reports
| Screen | Status | Stage | Notes |
|---|---|---|---|
| Group executive home | designed #1 · **shape built (brick 15); group figures and Exceptions yesterday strip (Stage 1 close-out)** | 6 | Built: the "All hotels" Home for group-wide people: figures, hotels as rows that open each hotel's Home, Needs attention across the group. The owner and group admins get real group figures (`home.group`: occupancy tonight, ADR, RevPAR and revenue this month from closed days, the Manager's flash sums) and the **Exceptions yesterday** strip (each hotel's last closed day, count and naira total per type, Open Leakage). Period switch, department and channel mix, pace and city ledger ageing come with their modules |
| Owner's daily report, leakage view | designed #20 · **built (Stage 1 brick 16; quick turns and notes Stage 2 brick 9)** | 1 | `/leakage`: one hotel's closed day (date arrows), the four figures, Revenue and Cash collected, then exceptions by type with who, reason, approver and amount; lines open the reservation, Cash › Matching or the housekeeping board (a re-made room). **Quick turns · revenue, not a reduction**. Each line's notes button opens the side panel: the facts, the notes, **Your note** with **Ask {GM}** / **Add note**, **Mark reviewed** or **Reopen**; the line then reads "Asked Tunde · 07:01" or "Reviewed by Adaeze · 07:20". Email as plain text (`OwnerEmail`). Resolving, the 30-day trends and by-staff tables come later (see CHANGES.md) |
| Board pack | designed #18 | 6 | |
| **Report viewer template** | designed #35 · **built (brick 15)** | 1 | One layout for all catalogue reports: filters, totals, export PDF/Excel, print. Built: Reports (catalogue grouped Front office, Money, Control) and twelve reports; room status, exceptions, POS and stock reports come with their modules |
| KPI drill-down | partial #35 | 6 | From a stat to the records behind it |

## Compliance
| Screen | Status | Stage | Notes |
|---|---|---|---|
| **Licences and permits tracker** | designed #42 | 2 | In PRODUCT.md but no screen: expiry timeline, documents, alerts |

## Running Vento as a business (internal)
| Screen | Status | Stage | Notes |
|---|---|---|---|
| Data import | designed #23 · **built (data import)** | 1 | Settings › Data import: rooms, guests, companies, future reservations with deposits and city ledger opening balances from our templates (.xlsx with a Notes sheet, or .csv); preview with problems by row, column and value, rows already in Vento, the first rows as they'll be created; Import with progress; result with Undo for 24 hours (kept rows listed). No column mapping step and no stock or employees yet (spec, Out of scope) |
| Customer billing (plan, invoices) | designed #46 | 6 | Pricing model still open |
| Support access consent (customer side) | designed #46 | 6 | Grant time-limited access |
| Support console (Vento staff) | pattern | 6 | Internal; plain design is fine |

## Screens that will change as the work goes on
Design these now, but expect a revision when the trigger happens.

| Screen | Trigger | What changes |
|---|---|---|
| Rates grid, channel status, OTA conflict alert (#8) | Channel-manager provider chosen | Mapping, error types and what restrictions the provider supports |
| Folio, invoices, receipts (#7, #21) | NRS (formerly FIRS) e-invoicing rules confirmed and a provider chosen | Invoices are issued without a fiscal number today, behind `EInvoiceProvider` (decision 0035); the provider adds the IRN, QR code and rules on cancelling issued invoices |
| Payments, payment matching, shift close (#7, #15) | POS terminal providers and foreign-currency settlement decided | Reference fields, USD at the desk or not; statement import vs live matching decided: import (owner, 29 Nov 2026, brick 11) |
| Check-in and registration card (#6, #21) | Legal guest registration fields verified | Fields and wording |
| Printed receipts and kitchen tickets (#21) | Printers certified, print bridge decided | Layout widths, printing settings screen |
| Check-in key step (#6) | Key-card integration after v1 | "Encode key" instead of "record key issued" |
| Guest messages, owner's daily report (#20) | WhatsApp provider and template approval | Message text must match approved templates |
| Payroll run (#16) | 2026 PAYE rules final | Deduction lines and wording |
| Approval prompt, permissions editor (#22) | Pilot hotels confirm limits | Default limits, maybe more approval levels |
| Tape chart (#3) | First hotel with 200+ rooms | Density, zoom levels, filters |
| Executive home, board pack (#1, #18) | Real data from pilots | Which KPIs earn their place |
| Customer billing | Pricing model decided | Plans and limits shown |
