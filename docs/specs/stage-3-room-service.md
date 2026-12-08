# Stage 3 brick 6b: room service by phone

Plan row 6b of [stage-3-plan.md](stage-3-plan.md). A guest calls the kitchen from their room; the waiter or cashier who answers takes the order on a POS tablet against the **room number** instead of a table, sends it to the kitchen, and settles it with the existing bill, payment and post to room flows. Offline too, from the tablet's saved in-house list.

**Decided (owner, 8 Dec 2026):** "Yes both, guest calling the kitchen is the major use case." Room service by phone is the main F&B use case, so plan ⚑ 9's "room service as its own outlet" is reversed: room service is an outlet kind. Ordering from the guest app still waits for Stage 4 or later.

## Rules
- **Outlet kind `room_service`** beside `restaurant` and `bar`, set up on Restaurant & bar › Outlets and tables like the others: name, closes at, price basis, the stations that serve it, and its own item prices (brick 1's price per outlet). It has **no tables**: adding one is refused ("Room service takes orders by room number, so it has no tables."), and an outlet with live tables can't become room service until they are removed. An outlet with open orders can't change to or from room service. Its menu can go on guests' phones like any outlet (brick 2b).
- **Taking an order** (`pos.check.open` with `room` instead of `tableId`, permission `pos.order`, PIN session OK, on the offline allow-list): the waiter taps **New order** and types the room. The tablet's saved in-house list (brick 6's `pos.inHouse`: room, display name, stay, no contact or ID data) names the guest: "Room 502 · Mr Daniel Mensah · in house". A room with no guest is refused on the tablet: "Room 305 has no guest in house." The command carries the room and the stay the tablet saw; the server checks again, at once or at sync, that the stay is checked in, in that room, at this hotel, and that the outlet is a live room-service outlet. A refusal at sync goes to Needs attention like any POS command. A table outlet refuses a room, and a room-service outlet refuses a table.
- **The order** is a check with the room, the stay, the room number and the guest's display name as they were when it was taken, and no table. Covers are 1 and every line is Shared (no seat picker). Lines, Send, voids, comps, bill, split and merge are the same commands as at a table. A split's parts keep the room; only orders for the same stay merge ("Both orders must be for one room."). **Send** checks again, at once or at sync, that the guest is still checked in to that room; after checkout it is refused ("Room 502 checked out. Take payment for this order or void it.") and a refusal at sync goes to Needs attention.
- **`pos.inHouse`** is readable with `pos.order` as well as `pos.post_to_room`: anyone with `pos.order` can read the hotel's in-house list (room and display name only), because order-takers need it to name the guest. Same data as before.
- **Tickets** (kitchen display and 80mm) read "Room service · Room 502" with no covers: the big box says ROOM 502, the KDS ticket title is "Room service · Room 502", and the spoken alert says "New ticket: Room 502".
- **Settlement** reuses brick 5's bill and Pay sheet and brick 6's post to room unchanged. Post to room opens with the order's room filled in and fixed: a room order posts only to its own room and stay ("This order is for Room 502. Post it to Room 502 or take another payment."). The folio posting's description reads "Room service · Room 502 · Check 42".
- **Night audit** (brick 8): an open or billed room-service order with something owed is listed like any open bill, "Room service · Room 502 · ₦18,500.00 · open since 20:05 · Halima", and blocks Run. The past-closing exception (`pos_bill_open_past_closing`) uses the outlet's closing time the same way.
- **Permissions:** the existing POS rows (`pos.order`, `pos.void_before_send`, `pos.void_after_send`, `payment.take`, `pos.post_to_room`). No new row.
- **Audit:** `pos_check.opened` records the room, the stay and the guest's display name instead of the table; the other events are unchanged.

## Data (migration 0054)
`pos_outlets.kind` allows `room_service`. `pos_checks.table_id` becomes nullable, with `room_id` (composite key to the hotel's room), `room_stay_id`, `room_number` and `room_guest_name`, and a check that a check has a table or a room, never both or neither, and that the four room columns come together. `room_stay_id` has no foreign key (as `posted_stay_id`): importing the stays table into the POS schema makes a cycle of schema modules; the server checks the stay.

## Screens
No design exists: built from the POS table map and order screen's look (`docs/design/CHANGES.md`).
- **Room service orders** (`/pos` at a room-service outlet, in place of the table map): the open orders newest first, each with ROOM 502 large, the guest's name, items count, check number, time taken, server, total, Billed or Not sent, and minutes since it was taken (amber over 25 minutes with nothing sent, as on the table map). **New order** (primary). Empty: "No open room-service orders. When a guest calls, tap New order and type their room."
- **New room-service order** dialog: Room number, the guest's line or the refusal, **Open order**.
- **Order screen**: title "Room 502 · Mr Daniel Mensah", no Covers stepper and no seat picker; **Back to orders**.
- **Outlets and tables**: the kind picker offers Room service with "Orders are taken by room number for guests in house, so it has no tables."; the table map card skips it; its Tables column reads "By room".
- **Choose an outlet**: "Room service · orders by room · Closes 23:30".

## Demo seed
Kora Victoria Island gets **Room service** (room service, closes 23:30, prices all-in). KITCHEN-1, GRILL-1 and BAR-2 serve it. Room-service prices: Jollof rice with chicken ₦15,000, Goat meat pepper soup ₦12,000, Chapman ₦6,500, Star lager ₦4,500 (no Club sandwich in the demo menu). The seed's try-it list has a Room service line (room 308, Ms Ebere Nnamdi; 305 has no guest).

## Not built (needs the owner's OK)
- Ordering from the guest app or the QR menu (Stage 4 or later).
- Delivery tracking (assigned runner, delivered at), tray collection, a room-service charge or minimum order.
- A guest who is not in house (day guest, visitor) ordering to a room.
- Moving an order from one room to another.

## Tests
`apps/api/src/pos/room-service.test.ts` (setup with no tables and room-service prices; open, add and send against an in-house room with tickets per station; replayed open; the kitchen display's ticket reads the room; refused room not in house, a room at a table outlet and a table at room service; another group and a waiter limited to another hotel, including the in-house list; post only to its own room; replay with another stay or outlet refused; Send refused after checkout; split keeps the room, two rooms never merge; kind change refused with open orders or tables; night audit lists it and post to room settles it on Folio A); `order-model.test.ts` (an order opened offline shows its room and guest); e2e `room-service.spec.ts` (desktop: refused room, order for 308 sent, billed and posted to the room, then offline from the saved list; phone); accessibility line for the order list, New order and the order screen, light and dark.
