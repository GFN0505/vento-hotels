# The golden thread: Mr Mensah's Acme stay

One record followed through all ten modules, from Acme Energy's travel desk booking a room to the group dashboard that shows what the stay earned. The other walkthroughs follow one person through their shift; this one follows one stay through everyone's shift. Use it to:
- **see how the modules connect** (`docs/PRODUCT.md`, *How modules connect*): if a hop here can't happen, a module boundary is wrong;
- **demo** the product end to end (about 20 minutes on the demo seed);
- **test** the connections: it becomes one e2e spec that grows with each stage.

Every fact about 25 Nov 2026 comes from the other walkthroughs, which are linked at each hop. This file adds the days around it (the booking, 26–28 Nov, the invoice, the payment and payroll) and doesn't change anything they say.

## Who, goal, device, stage
- **The record:** Mr Daniel Mensah (Ghanaian, Acme Energy Ltd), Executive King, room 502, 25–28 Nov 2026 · 3 nights, Acme Energy rate ₦180,000.00 per night room only, incl. taxes and service charge, room nights routed to Acme Energy Ltd (corporate account CL-0001).
- **Who touches it:** Acme's travel desk, Tunde Bello (GM), Chiamaka Eze (front desk), Emeka Nwosu, Halima Yusuf and Femi Adeyemi (Calabash), Blessing Udo and Grace Akpan (housekeeping), maintenance, Ibrahim Musa (night audit), Kunle Ade (finance, group), Yetunde Ogunleye (HR, group), Mrs Adaeze Okafor (owner).
- **Goal:** every naira and every room night from this stay can be traced from booking to folio to ledger to city ledger to bank to payroll to the owner's dashboard, with no hop re-keying data from another module.
- **Stage:** first works in stage 1 (book, check in, night audit, settle to Acme, owner's daily report); complete at stage 6 (group analytics). See *Stage* below.
- **Screens:** numbers from `docs/design/claude-design-prompt.md`, given at each hop.

**Amounts.** Room prices are all-in (decision 0032): one Acme room night is **₦180,000.00** with the taxes inside it. At the **illustrative** rates in `README.md` (10% service charge, VAT 7.5%, Lagos consumption tax 5%, each on the net) it includes service charge ₦14,693.88, VAT ₦11,020.41* and consumption tax ₦7,346.94*, leaving ₦146,938.77 room revenue (net plus the rounding kobo). Three nights are ₦540,000.00, not more on top. Menu prices are all-in too (Stage 3 plan ⚑ 1): Mr Mensah's dinner is **₦27,000.00** with the taxes inside it (net ₦22,040.82, service charge ₦2,204.08, VAT ₦1,653.06*, consumption tax ₦1,102.04*). Amounts marked * use the illustrative rates. Tests read rates from configuration.

## The thread

Each hop lists the module, who acts, the screens, the record created or changed, and the rules that protect it.

**Rules used below:** **Scoping** (every row carries `organizationId`; staff limited to properties or entities see only those) · **Availability lock** (inventory per room type and date changes only inside a locked transaction) · **Append-only posting** (folio postings are never edited; corrections are linked negative postings) · **Business date** (postings belong to the property's business date, which only night audit moves) · **Audit event** (every write records actor, device, property, business date, before → after, reason, approver) · **Permission limit** (module × action with limits from `DOMAIN.md`; above a limit needs an approver who isn't the requester).

### 1. Acme's travel desk books (Tue 10 Nov → Sat 14 Nov)
- **Module:** 1 Reservations & Front Desk, with 3 Guests & Sales (corporate account).
- **Who:** Acme's travel desk emails the hotel on 10 Nov, before go-live, so it is entered in the old PMS. Tunde brings it into Vento on 14 Nov with the future reservations import ([going-live](going-live.md), step 9). After go-live the same booking is made in New reservation (#4): Chiamaka picks **Corporate account** "Acme Energy Ltd · CL-0001" (one extra click), Acme's plans come first under "Acme Energy Ltd's rates", and Review says "Bill to Acme Energy Ltd · room nights · guaranteed by Acme" (brick 12). The import row carries the account number, so the same follows from the account.
- **Screens:** 23 data import, 10 corporate account (Acme), 5 reservation detail; after go-live 4 new reservation with the corporate row.
- **Record:** reservation, source `corporate`, status `confirmed`, `corporateAccountId` Acme, guarantee `company` (Acme has credit and pays for room nights), no deposit. One stay: Executive King, 25–28 Nov · 3 nights, rate plan Acme Energy (`ACME`) at ₦180,000.00 room only, all-in, room 502 pre-assigned, note "Quiet room" from the travel desk. Routing on the stay: **room nights** to Folio B (from Acme's **Pays for**), bill-to account Acme; everything else → guest folio. Guest profile for Mr Mensah, merged with "D. Mensah" during the guest import (going-live, step 5).
- **Protected by:** *Scoping:* Acme is set up once for the group; Acme Energy is a corporate-only plan at Kora Victoria Island linked to Acme, offered only on Acme's bookings (a crafted request for it without Acme is refused, `PLAN_NOT_LINKED`). *Availability lock:* the import goes through the booking service; the Executive King rows for 25, 26 and 27 Nov are locked, checked against the overbooking limit (0) and decremented. *Audit event:* `import.applied`, `reservation.created` with the import job and source reference, the account and guarantee `company`; re-importing the row reports "already exists".

- **OTA variant (Stage 4 brick 5):** the same stay booked on Booking.com instead. Channex sends the booking revision; Vento pulls it (at once from the webhook, else within 5 minutes), stores the raw payload with the virtual card dropped, and books it through the same booking service as the desk, as "Booking.com": source `ota`, Booking.com reference 4705123456, **Paid by OTA**, at Booking.com's nightly prices (all-in), no deposit, no confirmation message from Vento. *Availability lock:* the Executive King rows for 25, 26 and 27 Nov are locked in the same order as the desk's; if the last one went to a walk-in a moment earlier, the booking is still taken, flagged **overbooked**, shown under Needs you now for Tunde and Chiamaka, and channels get 0 for those nights at once. A change on Booking.com (one night more) or a cancellation reaches the same reservation by its reference, in order; a replay is ignored. *Audit event:* `reservation.created` with the channel, reference and revision; `reservation.overbooked` when short. Channex is acknowledged only after the reservation is committed.
- **Chat variant (Stage 4 brick 8):** Acme's travel desk messages the hotel's WhatsApp at night instead: "Executive King, 25–28 Nov, 1 adult?" The booking assistant answers within seconds with the live all-in price for the three nights from the booking site's quote and a link with the stay filled in; it never quotes Acme's corporate rate (corporate-only plans are never on the site) and hands over "Can you do the Acme rate?" as `discount`, so Chiamaka takes over in the morning and books Acme's rate from the chat as hop 1 does. A booking the guest makes from the link is the site variant with source WhatsApp. *Audit event:* none for the assistant's reply or hand-over (the turn is recorded under Recent answers); `reservation.created` as usual.
- **Travel agent variant (Stage 4 brick 10):** Mr Mensah's trip is arranged by Skyline Travel & Tours instead of Acme's travel desk. Skyline emails Chiamaka its reference SKY-55821. In **New reservation** she picks **Travel agent: Skyline** where the corporate account would go (one or the other, never both: "Pick a travel agent or a corporate account, not both") and types **Agent's reference** SKY-55821. Room & rate lists Skyline's linked plan, Agent net (a Linked accounts and agents only plan, so never on the booking site, channels or the assistant), first. *Record:* source `travel_agent`, the agent, the reference and Skyline's commission **10.00%** copied onto the reservation; guarantee and deposit as for any booking (agents have no credit yet). *Sees:* "Travel agent · Skyline Travel & Tours · ref SKY-55821 · commission 10% (not tracked)" on the reservation, the agent's line on the tape chart, and the booking on **Guests › Travel agents › Skyline** with the count and room nights. *Protected by:* the reference is refused the second time for Skyline at Victoria Island, naming the booking it's on; an archived agent is refused ("Skyline Travel & Tours was archived. Pick another agent or book without one."), also when a request is resent; Agent net without Skyline on the booking is `PLAN_NOT_LINKED`. *Audit:* `reservation.created` carries the agent and reference. Nothing is sent to the agent and no commission is posted.

### 2. Channels see one fewer Executive King
- **Module:** 2 Booking Engine & Channel Manager.
- **Who:** nobody; Vento does it.
- **Screens:** 8 rates and restrictions / channel manager (last sync, sync errors): the Rate calendar's channel status line and **Rates & channels › Channels** (mapping, Sync log).
- **Built (Stage 4 brick 4):** Kora Victoria Island is connected to its channel manager (Channex; Demo channels in the demo seed) with Booking.com, Expedia and Airbnb mapped for every room type on BAR. The import's transactions write ARI changes for Executive King on 25–27 Nov; the debounced push a few seconds later sends Available (2 of 3 on those nights) and shows in the Sync log as one Change, "Executive King · 25 Nov – 27 Nov · availability", Sent. The Rate calendar says "Channels up to date · 1 min ago". Acme Energy is corporate-only, so it is never sent.
- **Record:** an ARI update for Executive King on 25–27 Nov, sent through the `ChannelProvider` after the import job (the job's changes coalesce into one push). On 25 Nov it happens again when maintenance puts 503 out of order (hop 7).
- **Protected by:** *Availability lock:* ARI is read from the same inventory rows the booking just changed, after the transaction commits, so channels never see a room that is already sold. *Scoping:* the push carries only Kora Victoria Island's mapped room types. A failed push shows on #8 and is retried; a full resync is on demand.

### 3. Pre-arrival message and guest app (Mon 23 Nov)
- **Module:** 3 Guests & Sales (guest messages), 9 Guest App.
- **Who:** Vento sends; Mr Mensah answers on his phone.
- **Screens:** 43 message templates and log, 17 guest app, 30 arrivals.
- **Built (Stage 4 brick 3):** the message half. The pre-arrival WhatsApp goes at 10:00 Lagos two days before arrival and shows in **Guests › Messages › Log** and on the reservation's page as Read (the demo seed has it). The guest app half (arrival time, confirming the stay) is still to come, so the message carries the manage link, not a check-in link.
- **Record:** a guest message (pre-arrival template, WhatsApp to his `+233…` number, delivery status logged) two days before arrival, with the hotel address and a check-in link. In the guest app he sets his arrival time to 11:30 and confirms his stay. He doesn't upload his passport, so the desk scans it at check-in (hop 4). The stay gets ETA 11:30, which is the "Early arrival 11:30" tag on arrivals and on Blessing's list.
- **Protected by:** *Scoping:* the guest app link opens only this reservation, and it shows only his own folio (see Open questions on the Acme folio). *Audit event:* `reservation.modified` with source `guest_app`. Marketing messages need consent; this one is a service message.

### 4. Check-in to 502 with routing (Wed 25 Nov, 11:35)
- **Module:** 1 Reservations & Front Desk, with 5 Housekeeping (room readiness).
- **Who:** Chiamaka. Blessing cleaned 502 after the previous Acme guest left at 07:40; Grace inspected it at 11:10 ([room attendant's shift](room-attendant-shift.md), steps 3–10).
- **Screens:** 30 arrivals, 6 check-in, 21 registration card, 7 folio.
- **Record:** stay `checked_in`; room 502 `occupied`; guest registration record with the foreign national section (passport `G1•••••12`, ECOWAS, arriving from Accra, next destination Accra); key 502 issued. Two folios: **Folio A** (Mr Mensah: extras) with a ₦30,000.00 cash deposit, and **Folio B · Acme Energy Ltd** (the company folio, linked to the account: room nights at ₦180,000.00 per night, created when the first one posts). The routing came from the booking; nothing to set at the desk. No room charge yet ([front desk morning](front-desk-morning.md), steps 10–11).
- **Protected by:** *Scoping:* Chiamaka sees only Kora Victoria Island; one guest profile is shared across the group. *Business date:* the deposit posts on 25 Nov, on her open cashier shift. *Audit event:* `guest.registration_captured`, `stay.checked_in`, `payment.taken`, `key.issued` (`folio.routing_set` only if the routing is changed, with a reason while in house). The passport number is encrypted at rest and masked in the UI (NDPA 2023).
- **Stage 1 note:** registration, the passport photo and check-in are built in Stage 1 brick 8 (the passport photographed with the desk camera, no MRZ reading, no key record); folios and the deposit in brick 10; the company folio and routing from Acme's Pays for in brick 12.

### 5. Dinner at Calabash posted to room (25 Nov, 19:40–21:20)
- **Module:** 4 Restaurant & Bar POS.
- **Who:** Emeka (table 12), Femi (comp), Halima's outlet ([dinner service](waiter-dinner-service.md), steps 5, 9 and 11).
- **Screens:** 11 POS and kitchen display, 21 kitchen ticket, 22 manager PIN, 7 folio as front desk sees it.
- **Record:** POS check for table 12: Grilled tilapia with fried plantain (₦27,000.00) and a Chapman, comped by Femi ("Service delay during power cut"). Posted to room 502 offline at 20:45 and applied at 21:20: **₦27,000.00** all-in (Calabash's prices include taxes and service charge, plan ⚑ 1; the old ₦33,075.00 added them on top), with its tax lines inside it (service charge ₦2,204.08, VAT ₦1,653.06*, consumption tax ₦1,102.04*, net ₦22,040.82) on **Folio A**, because routing sends only room charges to Acme, as two postings (food `pos_food`, drinks `pos_drinks`) with source `pos` (**built, Stage 3 brick 6**; the front desk's **Room charges allowed** switch for the stay must be on).
- **Protected by:** *Permission limit:* the comp needs the F&B manager's permission and a reason (built in Stage 3 brick 4: the Chapman is ₦0.00 with no tax lines, its ₦6,000.00 menu price recorded as the comp's value, plan ⚑ 6); it becomes the "1 comp ₦6,000 (Femi)" exception in the owner's daily report. *Scoping and leakage:* post to room only for an in-house guest with a name check; offline, only because 502 was in the cached in-house list. *Business date:* posted on 25 Nov because 25 Nov wasn't closed. *Append-only posting:* the charge carries its tax lines and the POS check id. *Audit event:* `pos_check.posted_to_room`, comp with approver; replayed commands are idempotent.

### 6. Low stock becomes a purchase order (25–27 Nov)
- **Module:** 6 Inventory & Procurement.
- **Who:** Tunde (GM) raises the kitchen's requisition, Femi (F&B manager) approves it and Musa (storekeeper) issues it ([requisition](requisition.md)); Musa raises the PO; Tunde approves it; Musa receives it at the gate; finance (Kunle) enters the bill ([receiving](receiving.md)).
- **Screens:** 14 inventory (stock against par, requisitions, transfers, purchase orders), 29 approvals inbox, 44 receiving on a phone.
- **Record (built, Stage 5 bricks 10 and 11):** recipes are out of the MVP (owner, 7 Dec 2026; [Stage 5 plan](../specs/stage-5-plan.md)), so the dinner deducts no stock; stock moves only by issues, transfers, receipts and counts, and food cost comes from issues. On 25 Nov Tunde asks the Kitchen store for 4 kg of tilapia for the Kitchen on **RQ-VI-0001**; Femi approves it with his PIN and Musa issues it on his phone with his (Dr 5110 Cost of food ₦19,200.00, Cr 1310 Stock · food, at the average cost of ₦4,800.00 a kg). Tilapia falls to 8 kg, below its reorder level of 12, and shows **Below reorder level** with **Order tilapia**. Musa raises **PO-VI-0001** to Bariga Fresh Fish Ltd: 3 cartons of tilapia at ₦50,000.00 and 2 cartons of croaker at ₦55,000.00, **₦260,000.00**. It is over Musa's limit, so it waits for Tunde, who approves it in his inbox with his PIN (within his ₦500,000 limit); it is printed and marked sent. The croaker comes first, on **GRN-VI-0001** with a photo of the delivery note: 20 kg into the Kitchen store at ₦5,500.00 a kg, Dr 1310 Stock · food ₦110,000.00, Cr 2030 Goods received not invoiced ₦110,000.00; the order reads **Part received** with 3 cartons of tilapia to come. The tilapia is received at the gate later the same way and the order reads **Received**. The supplier's bill is entered **against the receipt** (Bills › Against a receipt) and clears 2030.
- **Protected by:** *Scoping:* stores and orders belong to Kora Victoria Island. *Permission limit:* `purchase_order.approve` (GM ≤ ₦500,000, finance ≤ ₦5,000,000, owner any; approval kind `purchase_order`, never the raiser). *Leakage:* a requisition is raised, approved and issued by three people (never the raiser approving or issuing); receiving more than ordered needs a reason (`received_over_order`); a bill above what was received at the ordered price is `bill_over_order` and needs someone other than the enterer; a transfer received short is `transfer_short`. *Audit event:* `requisition.submitted`, `requisition.approved`, `stock.issued`, `purchase_order.submitted`, `purchase_order.approved`, `purchase_order.sent`, `goods.received`.

### 7. Housekeeping turns the room, minibar, and the room next door (26 Nov)
- **Module:** 5 Housekeeping & Maintenance, with 6 Inventory (minibar stock) and 1 (folio).
- **Who:** Blessing (stayover clean, minibar), Grace (inspection), maintenance (WO-0412 on 503).
- **Screens:** 12 attendant view and board, 39 room checks, 13 work orders, 7 folio.
- **Record:**
  - 502 is on Blessing's list on 26 Nov as a stayover; Start → Done → Grace inspects. The 10:00 room check marks 502 occupied, which matches front office status: no discrepancy.
  - Minibar in 502 (**built, Stage 2 brick 10**): on 502's room page Blessing taps + on Coca-Cola (₦2,500.00) and + on Cashew nuts (₦5,000.00), then **Post ₦7,500.00 to room 502**: **₦7,500.00 all-in** (decision 0032: prices include taxes; the old ₦9,187.50* added the taxes on top) on **Folio A**, business date 26 Nov, as two desk charges `minibar`, department `beverage`, "Minibar · Coca-Cola × 1" (a drink) and "Minibar · Cashew nuts × 1" (food). At the illustrative rates the taxes inside are service charge ₦612.24* (₦204.08 + ₦408.16), VAT ₦459.18*, consumption tax ₦306.12* and net ₦6,122.45* (₦0.01 rounding on the cashews). Stock is deducted from the housekeeping store from Stage 5.
  - Next door, WO-0412 (AC compressor) put 503 out of order for 25–27 Nov on the morning of 25 Nov ([front desk morning](front-desk-morning.md), step 6). Vento refused the OOO until 503's guest had moved, and checked that Executive King wouldn't be short on 25 or 26 Nov, counting Mr Mensah's stay. *Stage 1 note:* Tunde puts 503 out of order from the tape chart; the work order link comes in Stage 2. The OOO removes one Executive King from inventory and sends a new ARI push (hop 2).
- **Protected by:** *Availability lock:* OOO changes the same Executive King rows the booking holds. *Append-only posting* and *Business date* for the minibar charge, which follows routing to Folio A (Acme pays room nights only; extras stay with the guest). *Idempotency:* the phone's key, so a resend from the outbox posts once. *Audit event:* assignment status changes, `room.status_changed` with the work order linked, `minibar.posted` naming Blessing, the phone, the lines and the total. Offline, minibar posting is allowed only for a guest in the phone's saved My rooms list.

### 8. Night audit posts the room, the ledger and the owner's report (each night; 25 Nov closed at 01:01 on 26 Nov)
- **Module:** 1 Reservations & Front Desk (night audit), 7 Finance (ledger).
- **Who:** Ibrahim ([night audit](night-audit.md), steps 9–14); the night auditor again for 26 and 27 Nov.
- **Screens:** 15 night audit wizard, 35 report viewer, 20 owner's daily report.
- **Record:** each night, one room charge of **₦180,000.00** with the tax lines inside it, on **Folio B** (the routing), keyed by stay + business date + `room`. In the reports for 25 Nov, Mr Mensah is one of the 85 occupied rooms and in the foreign nationals section of the guest register. The ledger journal for Kora Victoria Island, business date 25 Nov, posted to **Kora Hospitality Ltd** by the `ledger.post-day` job ("Created by night audit"), includes his lines (inside the day's lines, which are by charge code and payment method for the whole hotel):

  | Line (25 Nov) | Debit | Credit |
  |---|---|---|
  | Guest ledger: room night, Folio B | ₦180,000.00 | |
  | Room revenue (`rooms`) | | ₦146,938.77 |
  | Service charge payable | | ₦14,693.88 |
  | VAT payable | | ₦11,020.41* |
  | Lagos consumption tax payable | | ₦7,346.94* |
  | Guest ledger: Calabash dinner, Folio A | ₦27,000.00 | |
  | Food revenue (`food`) | | ₦22,040.82 |
  | Service charge, VAT, consumption tax payable | | ₦2,204.08, ₦1,653.06*, ₦1,102.04* |
  | Cash (Chiamaka's shift) / guest ledger (deposit) | ₦30,000.00 | ₦30,000.00 |

  Then the owner's daily report for 25 Nov is queued: occupancy 71% (85 of 119), ADR ₦159,000, and the comp from hop 5 among the exceptions ([owner's morning](owner-morning.md), step 1).
- **Protected by:** *Business date:* the date moves once the day close reconciles (decision 0036); a second run for 25 Nov returns "Already closed". *Ledger (Stage 5, decision 0040):* a job posts the journal right after the roll, never inside it, so a missing account mapping can't stop night audit; the journal balances because the day close already does, and any unmapped line goes to Suspense for finance to map. *Append-only posting:* a retry never posts a second room charge; mistakes after audit are corrections on the next date, linked to the original. *Scoping:* one journal per property per business date, posted to the entity that owns the property; the GM sees their own hotel's P&L only (`pnl.view`), while the trial balance and journals stay with finance and the owner (`ledger.view`). *Audit event:* `night_audit.started`, `night_audit.completed`, `journal.posted` (source `night_audit`, actor Night audit).

### 9. Check-out and settle to Acme's city ledger (Sat 28 Nov, morning)
- **Module:** 1 Reservations & Front Desk, 7 Finance (city ledger).
- **Who:** Chiamaka (or the agent on the morning shift).
- **Screens:** 30 departures, 7 folio and check-out, 21 A4 invoice.
- **Record:**
  - **Folio A:** dinner ₦27,000.00 + minibar ₦7,500.00 = ₦34,500.00, less the ₦30,000.00 deposit; balance **₦4,500.00** paid on the POS terminal with its reference.
  - **Folio B · Acme Energy Ltd:** 3 × ₦180,000.00 = **₦540,000.00** (taxes inside). On the Settle step **Settle to Acme Energy Ltd** is already chosen, with the credit line: Acme owes ₦4,810,000.00 (after Mr Ajibola's KHL-000119 on 25 Nov, if nothing else has changed) · in house ₦0.00 · this stay ₦540,000.00 · ₦9,650,000.00 left of ₦15,000,000.00. Within the limit: **Check out Room 502**.
  - Invoice **KHL-000120** (the next Kora Hospitality Ltd number if nothing else was issued since KHL-000119) for ₦540,000.00, issued 28 Nov, due 28 Dec · 30 days, frozen with its content hash; printed or downloaded as an A4 PDF from the check-out sheet (emailing it to Acme waits for an email provider). Receipt for Folio A on WhatsApp later (provider). Stay `checked_out`; 502 `vacant` + `dirty`, back on Blessing's list as a departure. A post-stay review request follows (hop 3's template set).
  - Ledger (Stage 5), business date 28 Nov: city ledger (Acme) Dr ₦540,000.00, guest ledger Cr ₦540,000.00; brick 12's invoice carries what that posting needs.
- **Protected by:** *Permission limit:* settling to the city ledger within the limit is allowed for front desk (`city_ledger.settle`); over it the Settle step asks for a reason and **Ask for approval** (kind `credit_limit`): a GM's, finance's or the owner's PIN on the same screen or their inbox, never Chiamaka's own; a GM or finance settling themselves gives a reason. The check that counts runs on the server inside the check-out transaction, under Acme's account lock: what Acme owes every Kora company, plus in-house charges on its other open company folios at every hotel, plus this bill. *Append-only posting:* the settlement is a `city_ledger` payment on Folio B (no shift, reference KHL-000120), not an edit; it can't be voided on the folio, only by a same-day reverse check-out, which voids the invoice and keeps its number. *Audit event:* `payment.taken`, `folio.settled_to_city_ledger`, `invoice.issued`, `stay.checked_out`; over the limit, the "Credit limit exceeded" exception.

### 10. Invoice, ageing, and Acme pays by transfer (28 Nov → Tue 15 Dec)
- **Module:** 7 Finance.
- **Who:** Kunle Ade (finance, group); Mrs Okafor and Tunde chase the October invoice ([owner's morning](owner-morning.md), step 6).
- **Screens:** 10 corporate account (Acme: invoices, payments received, ageing, statement, statements and reminders), 21 A4 statement, 34 payment matching queue; Stage 5: 45 receivables and 15 city ledger ageing with Allocate.
- **Record:** KHL-000120 ages in 0–30 days on Acme's account page. On 15 Dec Acme transfers **₦2,260,000.00** to Kora Hospitality Ltd's Zenith ••••4471 with a remittance advice naming two invoices: what's left of the 12 Oct opening balance (₦1,720,000.00 after the ₦2,000,000.00 of 23 Nov) and Mr Mensah's KHL-000120 (₦540,000.00). The transfer arrives on the next bank statement Kunle imports (Cash › Matching, Bank lines), with "Suggested: City ledger · Acme Energy Ltd · invoice number". He presses **Receive to city ledger**, confirms Acme Energy Ltd · CL-0001 and sees "after this". **Allocate** lists Acme's open invoices oldest first with an amount on each. The bank narration names KHL-000120, so it is prefilled first (₦540,000.00, "Named in the bank narration") and the rest oldest first (₦1,720,000.00 on the 12 Oct balance), which is what the remittance says; he checks it against the advice, leaving the 2 Nov one at ₦0.00: "Allocated ₦2,260,000.00 · Unallocated ₦0.00". (A narration naming no open invoice prefills oldest first, and he types the remittance's amounts.) **Receive ₦2,260,000.00**: both named invoices read Paid, stored as allocations (`city_ledger.allocated`). Acme's balance drops by ₦2,260,000.00. Ledger (Stage 5): bank (Kora Hospitality Ltd) Dr ₦2,260,000.00, city ledger (Acme) Cr ₦2,260,000.00.
- **Built (Stage 5 brick 3):** allocation to the invoices the remittance names, stored; a mistake is **Change allocation** on the receipt (with a reason). The statement's payment line names the invoices it paid. A credit note against KHL-000120 (for example a rate correction) is drafted by Tunde and approved by Kunle or Adaeze, numbered KHL-CN-000001 on approval.
- **Built (Stage 5 brick 4):** statements and reminders go by themselves. Kunle turned **Send reminders** on for Kora Hospitality Ltd in Settings › Companies (Acme's own switch is on by default), so on 1 December Acme's billing email got "Statement from Kora Hospitality Ltd · November 2026" with the statement PDF, how to pay (Zenith ••••4471) and the reference to use, and three days before KHL-000120 is due, "KHL-000120 is due on …" with the invoice PDF marked Copy. Acme's page lists each email under **Statements and reminders** with Delivered or Failed (Resend's reason, for example a full mailbox); when Acme asks for a statement Kunle presses **Send now** › **Send statement** ("Statement sent to accounts@acme-energy.example"). An invoice paid before a step gets no more reminders. *Protected by:* `city_ledger.remind` and access to every hotel of the company; audit events `city_ledger.reminders_switched`, `city_ledger.statement_sent`, `city_ledger.message_sent`; one email per invoice and step, and per account, company and month, even when the job is retried.
- *History (Stage 1 brick 12):* the receipt was applied **oldest first** at read time, so KHL-000120 showed Open while the 2 Nov balance looked paid; receipts made then were frozen as those oldest-first allocations when brick 3 landed.
- **Protected by:** *Scoping:* receiving needs `city_ledger.receive` and access to every hotel Kora Hospitality Ltd owns (Kunle has the whole group); the receipt's company is the bank account's company. *Append-only:* a wrong receipt has an 8-second Undo, then **Reverse receipt** with a reason (the line goes back to Money in; an exception for the owner), never an edit. A receipt only ever comes from a bank line, so every naira that lowers Acme's balance has the bank's own record behind it. *Audit event:* `city_ledger.received` (with what it was applied to at the time); `city_ledger.receipt_reversed` if reversed. An unreceived transfer ages on Bank lines and shows as an unmatched payment exception.

### 11. Service charge reaches the staff through payroll (Mon 30 Nov)
- **Module:** 8 HR & Payroll, with 7 Finance.
- **Who:** Yetunde Ogunleye (HR) prepares the November payroll run for Kora Hospitality Ltd from its employees (brick 12: Chiamaka, Blessing, Emeka and Halima among the 25 at Kora Victoria Island, each linked to their member); Kunle approves it.
- **Screens:** 16 payroll run review and payslip, 29 approvals inbox.
- **Record:** the stay put **₦47,393.88** into Kora Victoria Island's service charge payable for November: 3 × ₦14,693.88 inside the all-in room nights, ₦2,700.00 on dinner, ₦612.24 inside the all-in minibar. The payroll run distributes the month's pool as a "service charge share" pay component to the eligible staff (Chiamaka, Blessing, Emeka, Halima and others; the basis is an open question), before PAYE, pension, NHF, NSITF and ITF. Ledger: service charge payable Dr, salaries payable and statutory payables Cr.
- **Built (Stage 5 brick 13):** the run itself, without the service charge share. Yetunde opens **Employees › Payroll** with the hotel switch on Kora Victoria Island and presses **Prepare November**: the 22 salaried staff of Kora Hospitality Ltd (the three casuals are paid separately for now), each with gross, PAYE (cumulative, by state, from the dated pay rules), pension 8%, NHF 2.5% and net, employer pension, NSITF and ITF, and **What changed since October**. She sends it for approval; Kunle approves it in his inbox with his PIN. The approval posts one journal dated 30 Nov (Dr salaries and wages by hotel and department, employer pension, NSITF and ITF; Cr PAYE, pension, NHF, NSITF, ITF and net pay payable) and writes the remittance rows on Finance › Tax. He downloads the bank schedule (Excel), pays it at Zenith, **Mark as paid** (Dr net pay payable, Cr Zenith ••••4471, matched on Cash › Matching), and the payslips are emailed. The service charge share (the ₦47,393.88) comes with brick 15.
- **Built (Stage 5 brick 15):** the run now shares each hotel's pool: the service charge payable posted to Kora Hospitality Ltd's ledger for Victoria Island in November (Mr Mensah's ₦47,393.88 among it, from the night audit journals), less 0% kept back, by points × days worked from attendance among the eligible staff (Chiamaka, Blessing, Emeka, Halima and others; Grace and Bola 2 points). Each share is a "Service charge share" line, taxed as pay; the three casuals are on the run at daily rate × days. The approval journal debits service charge payable for what was shared instead of salaries and wages.
- **Protected by:** *Permission limit:* only finance or the owner approves a payroll run, and not the member who prepared or last changed it; the owner's own run is self-approved and on her report. *Scoping:* the run belongs to one entity and needs access to all its hotels; staff at other entities aren't in it. *Locks:* an approved or paid run never changes (service and database); approval waits while a pay rule it uses is To verify. *Audit event:* `payroll_run.approved` with totals only, never per-person amounts or account numbers. Statutory rates come from configuration with effective dates.

### 12. The owner sees it in the numbers (Thu 26 Nov onward)
- **Module:** 10 Executive Analytics.
- **Who:** Mrs Okafor.
- **Screens:** 1 group executive home, 20 owner's daily report, 18 board pack.
- **Record:** no new rows; read models over closed business dates. On 26 Nov the group home shows 25 Nov at Kora Victoria Island: occupancy 71% (85 of 119), ADR ₦159,000, RevPAR ₦113,571 (₦13,515,000 ÷ 119), revenue by department (Mr Mensah adds ₦146,939 to rooms and ₦22,041 to food that day), revenue by channel (corporate), and Acme in city ledger ageing. The November board pack counts his 3 room nights and ₦440,816.31 room revenue (net of tax and service charge), ₦22,040.82 food (net of the taxes inside its ₦27,000.00) and ₦6,122.45 minibar (beverage, net of the taxes inside its ₦7,500.00); the December pack shows Acme's payment.
- **Protected by:** *Scoping:* the owner sees all four properties; Tunde sees only Kora Victoria Island. *Business date:* figures come only from closed dates, and a property still before its audit shows its last closed date with a label. Post-audit corrections change the date they're posted on, not closed reports.

## Record → modules that touch it
Modules: 1 Reservations & Front Desk · 2 Booking Engine & Channel Manager · 3 Guests & Sales · 4 POS · 5 Housekeeping & Maintenance · 6 Inventory & Procurement · 7 Finance · 8 HR & Payroll · 9 Guest App · 10 Executive Analytics.

| Record | Created in | Changed or read by |
|---|---|---|
| Acme Energy Ltd (corporate account CL-0001, Acme Energy plans, Pays for, credit limit) | 3 (import at go-live, through brick 12's services) | 1 (booking, routing, settle), 7 (city ledger, ageing, receipt, statement), 10 (ageing) |
| Mr Mensah's guest profile | 3 (guest import, merge) | 1 (check-in), 9 (guest app), 3 (messages, stay history) |
| Reservation and stay (502, 25–28 Nov) | 1 (import / #4) | 2 (ARI), 3 (pre-arrival), 9 (ETA), 1 (check-in, check-out), 5 (room readiness), 7 (night audit), 10 (room nights) |
| Executive King availability, 25–27 Nov | 1 (booking) | 2 (ARI push), 5 (503 OOO) |
| Guest registration record | 1 (check-in) | 1 (guest register at night audit) |
| Folio A (guest) | 1 (check-in) | 4 (dinner), 5 (minibar), 1 (POS terminal settlement), 9 (live folio) |
| Folio B (Acme) | 1 (check-in, routing) | 7 (night audit room charges), 1 (settle to city ledger) |
| POS check, table 12 | 4 | 6 (recipe stock), 7 (posting), 10 (F&B revenue, comp in exceptions) |
| Stock, requisition, purchase order | 6 | 4 (recipe deduction), 5 (minibar stock), 7 (supplier payable), 10 (cost of sales) |
| Room 502 status and assignment | 5 | 1 (readiness, check-out), 5 (room check) |
| WO-0412 and 503 OOO | 5 | 1 (availability), 2 (ARI) |
| Ledger journals, Kora Hospitality Ltd | 7 (night audit, settlement, payment) | 8 (service charge payable), 10 (revenue, cash by entity) |
| City ledger invoice KHL-000120 (28 Nov) | 1 / 7 (settlement at check-out) | 7 (ageing, statement, allocation in Stage 5), 10 (ageing) |
| Bank transfer from Acme (15 Dec) | 7 (statement import, Money in) | 7 (receipt to the city ledger, allocated to the named invoices), 10 (cash by entity) |
| Service charge pool, November | 7 (tax lines on postings) | 8 (payroll run) |
| Audit events and exceptions | every module | 1 (owner's daily report), 10 (leakage) |

## Stage
| Hop | First works | Notes |
|---|---|---|
| 1. Corporate booking at the Acme rate | Stage 1 | Rate plans, corporate accounts with credit limits and data import are stage 1 |
| 2. ARI to channels | Stage 4 | Built in Stage 4 brick 4 (Channex). Stage 1–3: availability changes, nothing is pushed |
| 3. Pre-arrival message and guest app | Stage 4 | Before that, the ETA is typed by the desk |
| 4. Check-in with routing | Stage 1 | Room readiness from housekeeping from stage 2 |
| 5. Dinner posted to room | Stage 3 | Before that, front desk posts the charge by hand (#31) |
| 6. Requisition, issue, PO and receiving | Stage 5 | Recipes and stock deducted by sales are out of the MVP (owner, 7 Dec 2026) |
| 7. Housekeeping, minibar, OOO | Stage 2 | Minibar stock deduction from stage 5 |
| 8. Night audit and owner's daily report | Stage 1 | Ledger posting from stage 5: the chart of accounts, mapping, opening balances, manual journals, month locks and trial balance are built (Stage 5 brick 1); night audit posting to the ledger is brick 2 |
| 9. Check-out, settle to Acme | Stage 1 | Brick 12: credit check, numbered invoice PDF, balance and statement in Stage 1; ledger posting Stage 5 |
| 10. Invoice, ageing, transfer received | Stage 1, Stage 5 | Brick 12: receipt from the bank line, ageing and statement; Stage 5 brick 3: allocation to named invoices, WHT and credit notes |
| 11. Service charge in payroll | Stage 5 | Built (brick 15): the stay's service charge lines inside the pool; ₦44,693.88 until hop 5's dinner lands with POS |
| 12. Group analytics | Stage 6 | Owner's daily report figures from stage 1 |

## Where the thread can break
- **Routing missing on an imported booking:** the room charge would land on Mr Mensah's folio and he'd be asked to pay ₦540,000.00 at check-out. The import carries the account number, so routing comes from Acme's Pays for; if it's still wrong, the desk sets **Folio B pays: Room nights** on the folio with a reason and moves anything already posted.
- **Night audit run twice or resumed:** still exactly three room charges on Folio B, one per business date.
- **Dinner synced after 25 Nov was closed:** it posts to the current business date with the original time kept and is flagged for the auditor; the 25 Nov journal isn't touched.
- **Acme over its limit at check-out:** the Settle step reads "Over Acme Energy Ltd's ₦… limit by ₦…", needs a reason and a GM's, finance's or the owner's yes (PIN here or inbox); the stay can't be checked out with a balance unless it's paid or goes to the city ledger. Two hotels settling Acme at the same moment are serialized on Acme's account row, so they can't both slip under the limit.
- **A receipt only comes from a bank line:** a company paying by cash or cheque at the desk pays the folio like any guest; a cheque lodged later shows on the statement and is received from there. No receipt is typed by hand in Stage 1.
- **Transfer short of the invoices** (for example short by WHT): it's received for what arrived; in Allocate Kunle ticks **WHT deducted** on the invoice with the amount and the certificate number or **Awaited**. The invoice reads Paid with "WHT ₦… · Awaited" until **Add certificate**. A short payment without WHT stays owed and ages.
- **Charge corrected after audit:** a linked correction on a later date; the closed reports and the payroll pool for the original month don't change silently.
- **Another organization's Acme:** a company with the same name in another organization is invisible; every query is scoped by `organizationId`.

## Targets
- Demo of the whole thread on the demo seed: about 20 minutes.
- From any hop, the next record is one click away (folio → POS check → recipe; invoice → stay → folios; payment → invoices).
- ⌘K "Mensah" or "502" finds the stay from every module that can see it.
- The golden-thread spec runs in under 5 minutes in CI.

## Becomes tests
`apps/web/e2e/journeys/golden-thread.spec.ts`, on the demo seed, one `test.describe.serial` with one test per hop. A hop whose stage hasn't landed is `test.fixme`; the stage isn't done until its hops pass. Business dates are moved with the night audit itself, not by editing the database.

Stage 1 (hops 1, 4, 8, 9) runs on the seed's own VI-…-0482, desktop only (each screen is covered on a phone by its feature spec), with the seed's business date D standing for 25 Nov. Chiamaka runs the three audits so her shift carries to check-out; the checks' own screens are proven in `night-audit.spec.ts`, so the spec clears tonight's arrivals and departures through the audit's Mark no-show and Extend 1 night. Until POS (Stage 3), the dinner is posted on Folio A by hand before check-out. Hop 7 (Stage 2, passing since the Stage 2 close-out): the minibar runs on D (after check-in, before the first audit), posted by Blessing from 502's room page; 503 goes out of order D → D+2 from its AC work order (the seed's 503 was put out of order from the tape chart in Stage 1, so the hop takes that stand-in off first and checks Executive King's rooms left are unchanged); then the first audit closes D, Grace assigns 502 to Blessing for D+1, she cleans it as a stayover and Grace passes it. Hop 8 runs the other two audits. The ARI push stays `fixme` (Stage 4) and minibar stock too (Stage 5). A few assertions are left to the feature specs rather than repeated: `PLAN_NOT_LINKED` and availability per night (`apps/api/src/corporate/booking.test.ts`, `apps/api/src/reservations/*.test.ts`), the retried or resumed audit (`apps/api/src/night-audit/runs.test.ts`) and the invoice's content hash (`apps/api/src/city-ledger/invoices.test.ts`).

```ts
test.describe.serial("golden thread: Mr Mensah's Acme stay", () => {
  test("1 · Acme booking holds Executive King 25–27 Nov at ₦180,000 room only", ...);  // stage 1
  test.fixme("2 · ARI push for Executive King 25–27 Nov", ...);                        // stage 4
  test.fixme("3 · pre-arrival WhatsApp logged; guest app sets ETA 11:30", ...);         // stage 4
  test("4 · check-in to 502: two folios, room routed to Acme, ₦30,000 deposit", ...);   // stage 1
  test.fixme("5 · Calabash table 12 posts ₦27,000.00 to Folio A, not Folio B", ...);    // stage 3
  test.fixme("6 · tilapia issued to the kitchen; low stock leads to an approved, received PO", ...); // stage 5
  test("7 · minibar ₦7,500.00 all-in on Folio A, posted by Blessing from 502", ...);    // stage 2 (brick 10)
  test.fixme("7 · minibar stock deducted from the housekeeping store", ...);           // stage 5
  test("7 · 503 out of order D → D+2 from its work order (WO-0412 in the walkthrough)", ...); // stage 2
  test.fixme("7 · the out of order pushes ARI for Executive King D → D+2", ...);       // stage 4
  test("7 · stayover clean of 502 on D+1: Blessing turns it, Grace inspects it", ...); // stage 2
  test("8 · night audit posts one room charge per night to Folio B", ...);              // stage 1 (ledger lines fixme until stage 5)
  test("9 · check-out settles ₦540,000.00 to Acme within the credit limit; invoice issued", ...); // stage 1 (brick 12)
  test("10 · ₦2,260,000.00 transfer allocated to the 12 Oct balance and Mr Mensah's invoice", ...); // Stage 5 brick 3
  test("11 · Mr Mensah's service charge is in the month's pool and reaches the payroll run", ...); // Stage 5 brick 15
  test.fixme("12 · group home shows 25 Nov: 71%, ADR ₦159,000, Acme in ageing", ...);   // stage 6
});
```

Key assertions:
- Booking: Acme Energy can't be picked for a stay without Acme as the corporate account (`PLAN_NOT_LINKED`); the stay's routing is room nights from Acme's Pays for and the guarantee `company`; Executive King availability for 25–27 Nov drops by one in the same transaction.
- Check-in: routing sends room nights to Folio B · Acme Energy Ltd; no room charge exists before night audit; passport number never returned in plain text.
- Dinner and minibar: both land on Folio A with tax lines from configuration and the right business date; the comp is costed, not revenue, and is an exception.
- Night audit: three runs give exactly three room charges on Folio B; the 25 Nov journal for Kora Hospitality Ltd balances and contains the lines in hop 8.
- Check-out: Folio A and Folio B both reach ₦0.00; Folio B's `city_ledger` payment has no shift; Acme's balance rises by ₦540,000.00; an invoice with the next Kora Hospitality Ltd number exists with 30-day terms and a content hash.
- Payment: the receipt lowers Acme's balance by the line's amount and the line is matched; the allocation marks the named invoices paid; ageing still sums to the balance; the ledger posts only to Kora Hospitality Ltd.
- Payroll: the service charge pool for November equals the sum of service charge tax lines posted in November at Kora Victoria Island.
- Analytics: RevPAR = room revenue ÷ available room nights excluding 503; a front desk member can't open the group home.
- Every hop writes its audit events with actor, device, property and business date.

## Open questions
- **Booking hop in the spec:** in the seed, Mr Mensah's booking arrives by import (going-live, step 9). Should the spec start from the seeded reservation, or book it through #4 so the new reservation flow is on the thread? *Answered (brick 4):* seeded through the booking service in Stage 1 (VI-2611-0482 on Acme Energy, given by the seed while corporate bookings wait for brick 12), booked through #4 from brick 12. *Answered (brick 12):* New reservation has the corporate account row; the seed's reservation carries Acme, guarantee Company and routing room nights.
- *Answered (brick 12):* **routing source:** from the corporate account's **Pays for** (room nights · everything · nothing), copied to the stay at booking, changeable on the folio (a reason when in house). The future reservations import carries the account number, so routing comes from the account.
- **Guest app and the company folio:** may Mr Mensah see Folio B and Acme's negotiated rate in the guest app? Corporates often don't want guests to see the rate.
- **Pre-arrival for corporate guests:** sent to the guest, the travel desk, or both? Whose phone and consent count?
- **Low stock to purchase order:** *Answered (owner, 13 Dec 2026, Stage 5 plan ⚑ 10):* reaching the reorder level only flags the item; no automatic requisition or PO. POs are approved by the GM up to ₦500,000, finance up to ₦5,000,000, the owner any, never the raiser.
- **Demo world gaps:** no fish supplier is named (the storekeeper is Musa Danladi, maintenance Sani Bello and HR Yetunde Ogunleye, Stage 5 brick 12); recipe quantities and stock levels for tilapia aren't seeded yet.
- **Business date for back office:** city ledger payments and payroll belong to the entity, not a property. Which business date (or calendar date) do the 15 Dec payment and the 30 Nov payroll run post on?
- **Allocation and WHT:** *Answered for Stage 1 (owner, 29 Nov 2026):* oldest invoice first, worked out at read time; allocation per the remittance advice comes with credit notes and WHT in Stage 5. Still open: Do corporates like Acme deduct WHT from hotel invoices, and how is the shortfall recorded?
- **Service charge distribution:** on charges billed or on money collected? If collected, the ₦44,081.64 inside Acme's room nights waits until Acme pays on 15 Dec and goes into December's pool. On what basis is it shared (equal, points, department), and is it taxable under PAYE?
- ~~**Minibar department:** `beverage` or its own revenue code~~ *Answered (plan ⚑ 14, built in Stage 2 brick 10):* `beverage`, with each item's own tax category.
- *Answered (owner, 29 Nov 2026, brick 12):* **Stage 1 city ledger** produces the numbered A4 invoice PDF as well as the balance and statement; NRS e-invoicing comes through a provider later (decision 0035). The Acme rate is room only (rate plans spec).- **Comp cost in the ledger:** which accounts carry the cost of the comped Chapman, and at what cost (average cost at the time of sale)?
