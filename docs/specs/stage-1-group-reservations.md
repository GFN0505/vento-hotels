# Group reservations and rooming list

- **Status:** built (Stage 1 brick 14, 2026-11-30), waiting for the owner's answers to the open questions below; built as recommended.
- **Stage:** 1, brick 14 in [stage-1-plan.md](stage-1-plan.md). Depends on New reservations (4), Modify, cancel and no-show (6), Check-in (8), Folios and check-out (10), Corporate accounts (12), Night audit (13), Stay covered (13b).
- **Module:** Reservations & Front Desk
- **Walkthroughs:** `front-desk-morning.md` ("A wedding books ten rooms"); demo world in `docs/journeys/README.md`.
- **Screens:** Group reservation and rooming list (#32: GroupRes, GroupRooming, GroupEmpty, GroupError, GroupOffline, GroupResM). New group booking is a new sheet in the New reservation pattern (#4). Group check-in (#32 FDGroupCheckIn) and the group block (GroupBlock) are not in this brick.
- **Decisions:** [0038](../decisions/0038-group-master-folio.md): the master folio is Folio M of the group's first stay.

## Problem
Mrs Bello calls Kora Victoria Island: her daughter's wedding needs ten rooms for the weekend, the family pays for the rooms, and she'll send the names next week. Today Sade has to make ten separate bookings under Mrs Bello's name, invent a guest for each, and the room charges land on ten different bills. Nobody can see the wedding as one thing: how many rooms, who is still unnamed, what the family has paid and what it owes.

## Persona and job
- **Reservations / front desk** (Sade, Chiamaka; front desk PC): book a group in one go, add the names when the organiser sends them (often a WhatsApp list), check each guest in as they arrive. A few groups a month, each touched many times.
- **GM** (Tunde): see what the group owes and that its rooms are paid for before guests get keys.
- **Organiser** (outside Vento): pays one bill for the rooms; guests pay their own extras.

## Success looks like
- Ten rooms of two types booked as one reservation in under 2 minutes, in **one** booking transaction (all or nothing, the same availability locks as a single booking).
- Ten names pasted from a list and added in **3 clicks** (Add names, paste, Add 10 names).
- Every room night of the group lands on **one master folio**; extras stay with each guest.
- No group room gets a key while its nights aren't covered (decision 0037), and no unnamed room is checked in.

## User flow
Kora Victoria Island, business date D (25 Nov 2026 in the walkthroughs).
1. Reservations › **New group** (click 1). The sheet "New group booking".
2. Group name "Bello–Okafor wedding"; contact: find Mrs Funke Bello or add her (name, phone or email); dates D+10 → D+12; rate plan Bed & breakfast; rooms: Deluxe King **6** ("9 left"), Executive King **4** ("5 left"); "Room nights paid by" **The group, on one master folio** (default) or **Each guest**; source Phone. The summary shows 10 rooms · 20 room nights · the total incl. taxes and the deposit due.
3. **Book 10 rooms** (click 2). Toast "Bello–Okafor wedding booked · VI-2612-0101 · 10 rooms". The group page opens.
4. Group page: header "Bello–Okafor wedding" with **Confirmed**, the number, the contact, the dates and "10 rooms"; figures: rooms by type, **Named 0 of 10**, **Master folio** (balance, received), **Arrives** in n days. Rooming list: 10 rows "Name to come" · Deluxe King · 5–7 Dec · no room · **Unnamed**.
5. A week later the list arrives on WhatsApp. **Add names** (click 1) opens the sheet; paste one person per line: `Chiamaka Obi, 0803 555 0101, Deluxe King`. The check table shows each name, the room it fills and OK, or what to fix ("Add a phone number or email", "No Executive King room left to name"). **Add 10 names** (clicks 2–3). Toast "10 names added". Named 10 of 10.
6. One name is wrong: the row's **Change name** fixes it with the usual guest finder.
7. The deposit: **Open master folio** › **Take payment** (brick 10, as on any folio).
8. On D+10 each guest checks in from Arrivals as usual (named, "Bello–Okafor wedding" under the name). Room nights post to the master folio at night audit; the guest's own folio has only their extras.
9. A room drops out: the row's **Cancel room** (brick 6's cancel, for that room only, with its own penalty under its terms). An arrival who never comes: **Mark no-show** for that room (or night audit's step 2 marks that room alone).
10. When every room has left (or was cancelled or a no-show), the group page offers **Settle master folio**: at ₦0.00 it closes; billed to a corporate account it goes to the city ledger with one invoice.

## The rules
- **Group:** a reservation with a group name (2–60 characters) and 2–50 rooms, booked at one hotel on one rate plan, all rooms with the same dates and party at booking. Afterwards each room is its own stay: dates, room type and room change per room through Modify and Room move.
- **Contact:** the reservation's guest (phone or email, as every guest). The contact isn't a room's guest.
- **Name to come:** a room booked without a guest. It shows "Name to come" everywhere (Arrivals, the tape chart, reservations, the night audit), can't be checked in ("Add the guest's name first.") and holds its room like any booking. In the database the stay points to the contact with `nameToCome = true` (never shown as the contact).
- **Adding a name:** finds or creates the guest (name plus phone or email, the existing guest rule) and gives the room to them; changing a name before check-in replaces it. Rooms already checked in, checked out, cancelled or no-show keep theirs.
- **Paste:** one person per line: name, phone or email, and optionally the room type (name or code); commas, tabs or semicolons separate. Lines fill unnamed rooms of that type in order (any type when none is given); "Mr", "Mrs", "Dr" and similar are kept as the title. Up to 50 lines. Nothing is saved until **Add n names**, in one transaction; lines with a problem are shown and left out.
- **Master folio (Folio M):** when the group pays room nights, the group's one bill, number `{reservation number}-M` (VI-2612-0101-M), payer the corporate account (linked, as a company folio) or the group's name. Made at booking. Every room's routed charges post to it: **room nights** (room, meals in the rate, their taxes) by default, or **everything** when the corporate account pays for everything. Desk charges, payments, Paystack, refunds and voids work on it as on any folio; moving postings to or from it doesn't (yet).
- **Each guest pays:** no master folio; each room is billed like a single booking (a corporate account's routing to each room's Folio B, brick 12).
- **Cover (decision 0037):** a group room's own folio is checked as today. Its routed nights are covered by the master folio, up to what the master folio holds: received (confirmed transfers, cash, POS, verified Paystack) + Paystack waiting − the master's charges − the routed nights still to come of the group's other guests already in house. Billed to a corporate account, its credit left covers them instead (brick 12's company cover, unchanged). Not covered: take a payment on the master folio, or Pay later, as today.
- **Deposit due:** the sum of the rooms' deposits under the plan's rule (none when a company with credit guarantees it), met by payments on the master folio.
- **Cancel, no-show and check-out per room:** a group room is cancelled, marked no-show or checked out on its own. Cancelling the whole group cancels every room not yet arrived. The reservation's status follows its rooms: cancelled or no-show when every room is, checked in when every room left is in house or gone, checked out when every room left has gone, confirmed otherwise.
- **Settle master folio:** offered when no room of the group is confirmed or in house. At ₦0.00 it marks the folio settled; with a balance and a corporate account it settles to the city ledger (brick 12's settlement from the folio, its credit check and invoice); otherwise take a payment or refund first.

## Acceptance criteria

### Main path
- Given Deluxe King has 9 left on each night D+10 → D+12, when Sade books 6 Deluxe King and 4 Executive King for the Bello–Okafor wedding, then one reservation with 10 stays, each "Name to come", and 20 nights is saved, inventory rises by 6 and 4 per night, a master folio VI-…-M exists, and `reservation.created` carries the group name, the rooms and `masterFolio: true`.
- Given 2 Deluxe King are left on D+11, when she asks for 3, then nothing is saved and the sheet says "Only 2 Deluxe King left on 6 Dec." with the other types' rooms left.
- Given 10 unnamed rooms, when 10 pasted lines are added, then each room's guest is the found or new guest, `nameToCome` is false, and one `stay.guest_named` event per room is written; a resend with the same key changes nothing.
- Given a room still "Name to come", when the desk tries to check it in, then it is refused `NAME_TO_COME`.
- Given a group room in house, when night audit posts its night, then the room night and its taxes post to Folio M, and the guest's Folio A gets nothing.
- Given a group stay checks out with a night not yet posted, then that night posts to Folio M and the check-out settles only the guest's own folios.
- Given the master folio holds ₦1,000,000.00 and a room's nights come to ₦336,000.00 with no other room in house, then that room is covered; given another room in house still owes ₦800,000.00 of nights, then ₦136,000.00 of it isn't.
- Given 9 rooms checked in and 1 not, when night audit marks the arrival no-show, then only that room is a no-show and the reservation stays checked in.

### Organization isolation
- Every group read and write filters by the organization from the auth context; a reservation, stay or guest id from another group answers "not found". Pasted names create or find guests only in the member's organization.

### Property scoping
- A group belongs to one hotel. A member limited to other hotels gets "not found" for its page, names and master folio. New group follows the hotel switch; with All hotels, the hotel is picked in the sheet.

### Permissions, limits and approvals
- Booking a group, adding and changing names, cancelling or marking a room no-show: `reservation.manage` (front desk, GM, owner / group admin, revenue manager as today), PIN sessions allowed.
- The master folio: the folio permissions of brick 10 (`folio.post`, `payment.take`, voids, refunds and their approvals); settling it: `stay.check_out`, and to the city ledger `city_ledger.settle` with brick 12's credit limit rule and approval. No new permission.

### Audit events
- `reservation.created` with `group: { name, rooms, masterFolio }` and every stay.
- `stay.guest_named` per room: reservation number, group name, the guest before (null when it was name to come) and after.
- `stay.cancelled` / `stay.no_show` per room through brick 6's events (`reservation.cancelled` / `reservation.no_show` with `stayId`), with penalty as today.
- `folio.settled` for the master folio at ₦0.00; `folio.settled_to_city_ledger` (brick 12) with a balance.

### Leakage exceptions
- Unchanged: discounts, penalties waived, Pay later, voids and refunds on the master folio are exceptions as anywhere. A group room checked in on Pay later because the master folio is short is a Pay later exception.

### Offline behaviour
- Booking, naming and settling need a connection ("Booking a group needs a connection." with the offline banner). The group page shows the last loaded copy offline, its actions disabled. Payments on the master folio queue offline like any folio (brick 10).

### Business date
- Booked on the hotel's business date; room nights post on the business date night audit closes; a room can't be cancelled once its arrival business date has passed (mark it no-show).

### Tax lines
- Room nights on the master folio carry the tax lines in force each night, as on any folio (decision 0032); the master folio's print shows them.

### Foreign currency
- Not relevant: groups are priced and billed in naira; foreign cash on the master folio works as on any folio.

### Availability locking
- One transaction through the booking service: every night of every room locked in the order room type, then date; the sold-out check counts each type's rooms per night; two desks booking the last rooms can't both win (the existing concurrency test covers multi-room requests; a group test adds one).

### Empty, error and edge cases
- A group with every room cancelled shows them struck through with "Cancelled" and the master folio's balance.
- A name pasted twice fills two rooms (the same guest can't be in two rooms on the same night: "Chiamaka Obi is already in another room of this group on those nights.").
- More names than unnamed rooms: the extra lines say "No unnamed room left".
- The contact is archived later: the group keeps working.
- Archived hotel or rate plan: booking refused as for single bookings.

## Behind the scenes
- **Folio postings:** Folio M is a normal folio on the group's first stay with letter `M` (decision 0038): append-only postings, its own number, payer name, an optional corporate account. Night audit and check-out post routed room nights to it.
- **Night audit:** posts group nights to Folio M; step 2 lists each unarrived group room (Name to come shown) and marks it alone. An open master folio with a balance isn't a blocking check.
- **Ledger:** nothing new (Stage 5 reads postings by folio and department).
- **Jobs:** none.
- **Notifications:** none (sending the rooming list link to the organiser is later).

## UI copy
- Reservations toolbar: **New group**. Sheet title "New group booking". Fields: "Group name" (e.g. Bello–Okafor wedding), "Contact", "Rooms" with a count per room type and "n left", "Room nights paid by": "The group, on one master folio" · "Each guest". Primary **Book n rooms**.
- Group page: "Rooming list · 10", pills **All** · **Unnamed n**, row actions **Add name** / **Change name**, **Folio**, **Cancel room**, **Mark no-show**. "Name to come" in faint text. Figures: "Rooms", "Named", "Master folio", "Arrives". Cards "Rooms and rates" and "Master folio".
- Add names sheet: "Add names · rooming list", hint "One person per line: name, phone or email, room type (optional).", primary **Add n names**, "Fills n unnamed rooms. Registration cards print with these names."
- Errors: "Add the guest's name first." · "Add a phone number or email" · "No unnamed Deluxe King room left" · "Booking a group needs a connection."
- Master folio card: "Room nights and taxes → Master folio · {payer}" · "Everything else → Each guest pays" · **Open master folio** · **Settle master folio** ("Settle when every guest has left.").
- Empty (no rooms left on the group): "No rooms in this group now. Every room was cancelled." Error: "Couldn't load the group. Nothing changed. Try again."

## Demo seed
The **Ibekwe–Okoli wedding** at Kora Victoria Island, booked by Sade on D through the group service (last of the seed's bookings, so no other number moves): contact Mrs Folake Ibekwe, 6 Deluxe King and 4 Executive King on Bed & breakfast, D+10 → D+12, room nights on one master folio, no deposit yet; 7 of 10 rooms named, 3 Name to come. Outside the next seven days and away from D+15 and D+16, so the walkthroughs' counts stay as they are.

## As built
- The group page is the reservation's page when the reservation is a group (`reservations.get` says `group`).
- Cancelling the whole group: cancel each room still booked (the reservation's Cancel stays for single bookings). Night audit's No-shows marks a group's rooms one by one, with their stay.
- Night audit's preview counts a master folio without a corporate account under "to guest folios" (polish backlog).
- A group room's check-out sheet shows its nights as posted, without a line saying they went to the master folio (polish backlog).
- The check-in sheet's cover shows the master folio's part as covered, without naming the master folio yet (polish backlog).

## Out of scope
- Group blocks (allotments) with pick-up and release dates (Stage 4, design GroupBlock and the Pick-up figure on #32).
- Adding rooms to a group after booking (book them as a second group or single bookings for now).
- Group check-in of many rooms at once (#32 FDGroupCheckIn): each guest checks in from Arrivals.
- Uploading an .xlsx or .csv rooming list and sending the organiser a link; printing the rooming list.
- Different dates or rate plans per room at booking; a group rate typed for the whole group (use a plan, or a discount per room through Modify).
- Moving postings to or from the master folio.

## Open questions
1. **Names without contact details.** Rooming lists often have names only. As built, every name needs a phone or email (today's guest rule). Recommendation: keep it; the desk collects one at check-in anyway. Alternative: allow a name alone until check-in.
2. **When is a group room covered?** As built, the master folio covers rooms as they arrive, first come first served, up to what it holds (the same rule as a corporate account's credit). Recommendation: keep it. Alternative: no group room checks in until the whole master folio is paid.
3. **When does the master folio close?** As built, it stays open after the last guest leaves until someone settles it from the group page, so a late payment from the organiser doesn't hold up the last guest's check-out. Recommendation: keep it; night audit could flag an open master folio after 7 days (later).
