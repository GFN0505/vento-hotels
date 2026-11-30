# User walkthroughs

Real people doing real work in Vento, step by step. Each walkthrough ties screens, rules and edge cases together, so we can see where a flow is clumsy before we build it.

They are used for:
- **Specs:** the product-manager writes stage specs from them.
- **Design reviews:** walk the designs through them screen by screen.
- **End-to-end tests:** each walkthrough becomes a Playwright journey in `apps/web/e2e/journeys/`.
- **Training and sales demos:** they run on the demo seed (`pnpm db:seed`).

When a feature changes how someone works, update the walkthrough in the same change.

## The walkthroughs

Start with [the golden thread](00-golden-thread.md): it follows Mr Mensah's Acme stay through all ten modules and shows how they connect before you read any single role's walkthrough.

All walkthroughs describe the same day, 25 Nov 2026, at Kora Victoria Island, so the same rooms, guests and money carry across them.

| Walkthrough | Who | First works | Complete at |
|---|---|---|---|
| [Golden thread: Mr Mensah's Acme stay](00-golden-thread.md) | Everyone | Stage 1 | Stage 6 |
| [Front desk morning](front-desk-morning.md) | Front desk agent | Stage 1 | Stage 2 (room checks, work orders) |
| [Night audit](night-audit.md) | Front desk agent on the night shift | Stage 1 | Stage 5 (ledger posting) |
| [Owner's morning](owner-morning.md) | Owner / MD | Stage 1 | Stage 6 (group home) |
| [Going live](going-live.md) | Hotel GM and Vento onboarding | Stage 1 | Stage 5 (ledger opening balances) |
| [Room attendant's shift](room-attendant-shift.md) | Room attendant and supervisor | Stage 2 | Stage 2 |
| [Dinner service with a power cut](waiter-dinner-service.md) | Waiter, cashier, F&B manager | Stage 3 | Stage 3 |
| [A guest's stay](guest-stay.md) | Guest (booking engine and guest app) | Stage 4 | Stage 4 |

A journey's e2e test grows with the stages: steps that need a later stage are skipped (`test.fixme`) until that stage lands.

## The demo world
All walkthroughs use the demo seed, so names and numbers match across documents, tests and the designs in `docs/design/export/`. Everything here is made up. The demo world follows the Claude Design export; when the two disagree, change the walkthroughs, not the designs.

- **Organization:** Kora Hotels Group (4 properties, 382 rooms).
- **Companies (entities)**, as in the designs (Settings › Companies), all VAT registered:

  | Company | RC number | TIN | Owns |
  |---|---|---|---|
  | Kora Hospitality Ltd | RC 1184402 | 21847390-0001 | Kora Victoria Island, Kora Ikeja GRA |
  | Kora Hotels Abuja Ltd | RC 1290517 | 22910455-0001 | Kora Abuja |
  | Kora PH Ltd | RC 1377281 | 23308817-0001 | Kora Port Harcourt |

  The walkthroughs only need Kora Victoria Island under Kora Hospitality Ltd. Kora Lekki is not seeded: it is the hotel the owner adds in review ("Later: opening Kora Lekki" in `going-live.md`).
- **Properties:**
  - **Kora Victoria Island**, Plot 1412 Ahmadu Bello Way, Victoria Island, Eti-Osa, Lagos, with a placeholder Kora logo. 120 rooms: 14 on each of floors 3–10, 8 suites on floor 11. The walkthroughs happen here. Room types (code), guests, BAR rate (room only, per night, incl. taxes and service charge) and rooms:

    | Room type | Code | Bed · guests | Size | BAR | Rooms |
    |---|---|---|---|---|---|
    | Standard Queen | `STQ` | Queen and sofa bed · 2 adults, 2 children | 24 m² | ₦120,000 | 36: 301–314, 701–714, 801–808 |
    | Deluxe King | `DLK` | King · 2 adults + 1 child | 32 m² | ₦150,000 | 48: 401–414, 809–814, 901–914, 1001–1014 |
    | Executive King | `EXK` | King · 2 adults + 1 child | 40 m² | ₦210,000 | 28: 501–514, 601–614 |
    | Junior Suite | `JRS` | King + sofa bed · 3 adults + 1 child | 58 m² | ₦320,000 | 8: 1101–1108 |

    Floors 3–6 are one type each; floors 7–10 are mixed (7 Standard Queen, 8 Standard Queen 801–808 and Deluxe King 809–814, 9 and 10 Deluxe King). Features: 401 City view, connecting to 402; 406 City view; 407 Roll-in shower; 412 Near lift; 502 Quiet side (Mr Mensah's "quiet room"); 1102 Ocean view, Bathtub. Accessible: 307, 407, 507, 901. Tunde set the rooms up himself (`going-live.md` step 3). Standard Queen has a sofa bed, so the Okoro family (2 adults, 2 children) fits 302 at ₦120,000.00. Brick 7 assigns rooms to stays arriving in the next 7 days (7 left unassigned: Mrs Funmilayo Adebayo and another Deluxe King and a Standard Queen arriving today among them), with Mr Mensah in 502, Mrs Ngozi Okafor (Deluxe King, Bed & breakfast, 25–27 Nov, repeat guest) in 404, Mr Rasheed Shittu in 402 from 26 Nov and Mr Uchenna Okeke in 401 from 27 Nov; Mr Chidi Eze (Deluxe King, Bed & breakfast, 28–30 Nov) is in a Deluxe King room and Deluxe King is full on 29 Nov (delegates of the Lagos Fintech Summit, each in a room), so his Room move offers Executive King as an upgrade; marks 502, 301, 403, 504 and 1102 dirty and 303 and 408 clean (the rest inspected); Mr Emeka Kalu (Executive King, Nigerian, in house 23–27 Nov) was given 503 on 22 Nov, checked in by Chiamaka on 23 Nov at 14:20, and moved in house to 501 at 10:15 on 25 Nov (Maintenance; nights 23 and 24 Nov stay in 503, which turns dirty) so Tunde could put 503 out of order 25–27 Nov (AC compressor) at 10:25; 406 was out of order 22–24 Nov and 305 is booked out of order for plumbing on 1–3 Dec (Grace). At Kora Ikeja GRA the stays arriving in the next four days have rooms, one Executive King is out of order for a bathroom refit (Adaeze) and two rooms are dirty. Outlets: **Calabash restaurant** (06:30–23:00; main hall, terrace, private room), **Pool bar** (10:00–00:00), **Room service** (24 hours). Kitchen printers KITCHEN-1 and GRILL-1, bar printer BAR-2.
  - **Kora Ikeja GRA**, Ikeja GRA, Ikeja, Lagos, with no street yet (so completing a hotel's address can be tried on it). 86 rooms.
  - **Kora Abuja**, Plot 12 Aminu Kano Crescent, Wuse 2, Abuja Municipal, FCT. 104 rooms.
  - **Kora Port Harcourt**, 15 Tombia Street, GRA Phase 2, Obio-Akpor, Rivers. 72 rooms.
  - Every hotel: check-in from 14:00, check-out by 12:00, time zone Africa/Lagos.
  - The other three hotels use the same four room types and codes in simple blocks of 14 rooms per floor from floor 1, with the Junior Suites on the top floor: Ikeja GRA 28 / 28 / 28 / 2, Abuja 28 / 42 / 28 / 6, Port Harcourt 28 / 28 / 14 / 2 (Standard Queen / Deluxe King / Executive King / Junior Suite).
- **Rate plans:** Best available (`BAR`, room only), Bed & breakfast (`BB`, BAR + ₦18,000), Non-refundable (`NRF`, BAR − 10%), Acme Energy (`ACME`) and Acme Energy B&B (`ACME-BB`), corporate only. Prices include taxes and service charge (all-in, decision 0032), the same on Fri and Sat. Dates on Best available at Kora Victoria Island: **Festive season** 18 Dec 2026 – 2 Jan 2027 (₦140,000 / ₦175,000 / ₦240,000 / ₦360,000, min stay 2); Sat 5 Dec Deluxe King ₦165,000 and min stay 2 on all types; Wed 2 Dec Executive King closed to arrival. The other hotels have Best available, Bed & breakfast and Non-refundable: Ikeja GRA ₦95,000 / ₦120,000 / ₦165,000 / ₦250,000, Abuja ₦110,000 / ₦140,000 / ₦195,000 / ₦300,000, Port Harcourt ₦100,000 / ₦130,000 / ₦180,000 / ₦280,000.
- **Corporate rate:** Acme Energy, Executive King ₦180,000 per night at Kora Victoria Island (as in the tape chart design); Deluxe King ₦130,000 with breakfast.
- **Taxes and charges:** VAT, Lagos consumption tax and a 10% service charge, all from configuration, set up with one click and verified by Kunle Ade at Kora Victoria Island; a service charge change to 12.5% is scheduled for 1 Jan 2027. FCT and Rivers consumption taxes are added by hand. Amounts marked * in the walkthroughs use **illustrative** rates (VAT 7.5%, Lagos consumption tax 5%), the same as the designs — verify against current law before they go into the seed.
- **Reservations:** about 430 at Kora Victoria Island over the next 30 nights, booked through the booking service by Chiamaka Eze, Sade Bakare and Tunde Bello on earlier business dates (26 arriving on the business date, Mr Mensah's VI-2611-0482 among them; the next ten nights 60–80% full; Junior Suite 1 left 15 days out and sold out the night after, the Adeyemi–Nwosu wedding; Deluxe King 3 left 16 days out; one 10% Repeat guest discount by Chiamaka; one min-stay book-through by Sade) and about 20 at Kora Ikeja GRA; none at Kora Abuja or Kora Port Harcourt. Booking prefixes VI, IKJ, ABJ, PH. Dates follow the seed's business date (the walkthroughs assume 25 Nov 2026). Ms Sarah Collins is not seeded: she is the booking made in review.
- **Other illustrative values:** Deluxe King Bed & breakfast ₦168,000 (₦18,000 of it the meal allocation); deposit of the first night; free cancellation until 48 hours before arrival; FX ₦1,620 = $1 (CBN, 25 Nov 2026; finance can add a market rate for a day, with a reason) and ₦1,950 = £1 (rate source shown); bank accounts Zenith Bank ••••4471 (NGN, guest transfers for both Lagos hotels) and ••••9012 (USD) for Kora Hospitality Ltd; POS terminals Moniepoint · Desk 1, Moniepoint · Calabash and OPay · Pool bar at Kora Victoria Island; cash drawers Desk 1 and Desk 2 at Kora Victoria Island (Moniepoint · Desk 1 at both), Desk 1 at the other hotels. Shifts (brick 9): on 24 Nov Chiamaka's shift 1 on Desk 1 closed ₦2,500.00 short (taxi paid from the drawer), Tunde's shift 2 took over with ₦2,500.00 more after a top-up and closed balanced, Ibrahim's night shift 3 on Desk 2 closed ₦12,500.00 over (late check-out fee from the old system, approved by Tunde in his inbox, bag S-2210); on 25 Nov Chiamaka's shift 1 on Desk 1 is open with ₦50,000.00; Desk 2 is free with ₦20,000.00. Folios and payments (brick 10, through the services on their dates, inside those shifts, so the differences stay the same): on 24 Nov Chiamaka took Mr Kalu's ₦50,000.00 cash deposit for extras (Food and drinks ₦12,000.00 posted: ₦38,000.00 credit), Mr Kola Shittu's ₦183,750.00 deposit by POS (Moniepoint · Desk 1) for a new Best available booking 26–28 Nov, and posted Mr Asante's Laundry ₦8,000.00 (LDR-1874); Tunde took Mr Asante's ₦450,000.00 transfer and Mrs Okafor's ₦150,000.00 deposit by transfer (both Not confirmed), and Mr Chidi Okeke (Standard Queen, 23–24 Nov) paid ₦5,000.00 too much in cash, got it back from Tunde's drawer (the refund exception) and was checked out (his room night posted at check-out); on 25 Nov Chiamaka added Folio B · Lumière SARL to Mrs Dubois' stay (room nights to Folio B), moved her Laundry ₦8,000.00 there (Company pays), voided a Minibar ₦6,500.00 (Posted to wrong room: the void exception), took ₦300,000.00 by transfer on Folio B (Not confirmed), posted Mr Asante's Minibar ₦6,500.00 (Balance ₦14,500.00 plus his 3 nights to post at check-out) and cancelled Mr Shittu's booking after his deadline: the first-night penalty ₦150,000.00 was posted to Folio A and paid from his deposit, leaving ₦33,750.00 on Deposits held, Needs a decision. Mrs Okafor's ₦150,000.00 is on Deposits held until she checks in. The other hotels have no folios. Statements (brick 11): Zenith ••••4471 22–24 Nov and the Moniepoint report for 24 Nov imported by Kunle on 25 Nov at 08:30; Mrs Okafor's deposit and Mr Shittu's card deposit matched automatically; A.B. Trading ₦92,000.00 (22 Nov) unmatched over 2 days; Balogun ₦85,000.00 shared with Ikeja GRA; Calabash ₦71,050.00 card sale with no desk payment. The 25 Nov statement to upload is `apps/api/src/seed/files/zenith-4471-25-nov-2026.xlsx` (written by the seed, dated from its business date). Paystack (brick 11b): Kora Hospitality Ltd has **Demo Paystack** connected (local only; test mode, paying into Zenith ••••4471, fee paid by the guest, the default fee rates); Kora Hotels Abuja Ltd and Kora PH Ltd aren't connected. Chiamaka took Mr Rasheed Shittu's ₦150,000.00 deposit by Paystack transfer on her open shift 1 on 25 Nov (he paid ₦152,000.00), Confirmed by Paystack; a ₦100,000.00 transfer request on Mrs Dubois' Folio B expired with nothing posted. Paystack's settlement of 25 Nov (₦150,000.00) is fetched; its bank line is in `apps/api/src/seed/files/zenith-4471-paystack-26-nov-2026.csv` (written by the seed, dated the business date + 1) to import on Cash › Matching. Shared devices sign out after 90 seconds idle on restaurant tablets and 5 minutes on front desk PCs and housekeeping phones (as built, decision 0022).
- **Corporate accounts (brick 12, through the services on their business dates; D is the seed's business date, 25 Nov 2026 in the walkthroughs):**
  - **Acme Energy Ltd · CL-0001** (credit limit ₦15,000,000, 30-day terms, Pays for room nights): TIN 10293847-0001, RC 845512, 14 Adeola Odeku Street, Victoria Island, Lagos; contact Olumide Bassey (accounts payable, +234 809 441 0021), accounts@acme-energy.example; plans Acme Energy and Acme Energy B&B at Kora Victoria Island linked. With Kora Hospitality Ltd: opening balances "VI/2610/0214" of 12 Oct 2026 (D−44) ₦3,720,000.00 and "VI/2611/0362" of 2 Nov 2026 (D−23) ₦2,160,000.00, set up by Kunle in setup week; **KHL-000118** of 19 Nov (D−6), Mr Chinedu Okonkwo, Executive King on Acme Energy, 16–19 Nov · 3 nights, ₦540,000.00, settled at check-out by Chiamaka; a ₦2,000,000.00 Zenith ••••4471 transfer "TRF FROM ACME ENERGY LTD CL-0001" of 23 Nov (D−2) received by Kunle (applied oldest first to the 12 Oct opening balance: ₦1,720,000.00 still open); and, left to try, an unmatched line of 24 Nov (D−1) "ACME ENERGY LTD PYT KHL-000118" · ₦540,000.00, suggested for Acme. **Balance ₦4,420,000.00**; ageing on 25 Nov: 0–30 ₦2,700,000.00 · 31–60 ₦1,720,000.00 · 61–90 and 90+ ₦0.00; past terms ₦1,720,000.00.
  - **Mr Kayode Ajibola** (Acme): Deluxe King on Acme Energy B&B, 22–25 Nov, in house in a Deluxe King room the seed picks (printed under "Try today"), routing room nights to Acme, Minibar ₦4,500.00 on Folio A (Chiamaka, 24 Nov); due out today, his 3 nights (₦390,000.00) post to Folio B at check-out. Mr Daniel Mensah's VI-2611-0482 carries Acme, guarantee Company, routing room nights.
  - **Halden Oil Services · CL-0002** (Kora Port Harcourt's client): limit ₦10,000,000.00, 30 days, no rates; opening balances with Kora PH Ltd of D−95, D−70, D−40 and D−12 (₦3,500,000.00, ₦1,900,000.00, ₦3,850,000.00, ₦4,200,000.00): ₦13,450,000.00, **Over limit**, every ageing bucket used; not listed at Kora Victoria Island.
  - **Brightwater Capital Ltd · CL-0003:** TIN, limit ₦5,000,000.00, no rates and no invoices (the empty states).
  - **Invoice numbers:** Kora Hospitality Ltd **KHL** from 118 (continuing the old system), Kora Hotels Abuja Ltd **KHA** and Kora PH Ltd **KPH** from 1. Kora Hospitality Ltd's next invoice is **KHL-000119**.
  - Mrs Dubois' Folio B · Lumière SARL stays a payer by name, not a corporate account, to show the difference. The two Acme lines are part of the Zenith ••••4471 statement Kunle imported (brick 11).
- **People:**
  - Mrs Adaeze Okafor (owner)
  - Tunde Bello (GM, Kora Victoria Island)
  - Chiamaka Eze (front desk, morning)
  - Ibrahim Musa (front desk, night shift)
  - Blessing Udo (room attendant)
  - Grace Akpan (housekeeping supervisor)
  - Emeka Nwosu (waiter)
  - Halima Yusuf (restaurant cashier)
  - Femi Adeyemi (F&B manager)
  - Kunle Ade (finance, group)
  - Sade Bakare (revenue manager, Kora Victoria Island and Kora Ikeja GRA)
  - Ifeoma Nnadi (front desk, Kora Ikeja GRA, on FD-IKJ-01)
- **Signing in to the demo:** after `pnpm db:seed`, each person signs in as `firstname@kora.example` (e.g. `adaeze@kora.example`) with `DEMO_PASSWORD` from `.env.example`; the seed prints everyone's role and staff PIN. It also adds shared devices FD-VI-01, POS-VI-03 and HK-VI-07 at Kora Victoria Island and FD-IKJ-01 at Kora Ikeja GRA (none at Kora Abuja or Kora Port Harcourt), a pending invite for a Kora Abuja GM (`ngozi@kora.example`), and front desk's rate-override limit raised to 12% with a reason. Approvals (brick 5): Chiamaka's 15% at Kora Victoria Island approved by Tunde's PIN on FD-VI-01 and used, Ibrahim's 18% declined by Tunde ("Max 12% this week"), Chiamaka's 14% expired, and Sade's 30% at Kora Ikeja GRA approved by Adaeze in the inbox; all closed, so nothing is waiting after seeding. Changes (brick 6): at Kora Victoria Island a booking extended by a night, Kola Bankole's booking moved a day by Sade, a free cancellation, a late non-refundable cancellation to charge, a late cancellation Tunde waived, one Ibrahim asked Tunde to waive in his inbox (approved), a no-show from yesterday to charge, and three to try today (Kelechi Obi arriving tomorrow after free cancellation ended, and two arrivals today: Grace Eboh and Abubakar Sule, whose Abuja flight was cancelled); at Kora Ikeja GRA a late cancellation Sade waived. The seed prints today's three reservation numbers.
- **The house on 25 Nov (brick 8):** about 30 guests in house at Kora Victoria Island (arrived 22–24 Nov, some due out today), checked in by Chiamaka and Ibrahim with NIN registrations (registered in bulk, without ID photos); named: Mr Emeka Kalu (in 501 since the move), Mrs Claire Dubois (French, Deluxe King, 24–26 Nov: passport, business visa until 1 Feb 2027, entered 24 Nov at Lagos MMIA from Paris, next destination Abuja, Engineer; ID photo on file; Tunde revealed her passport number at 09:05 for an immigration officer), Mr Kwame Asante (Ghanaian, ECOWAS, visa Not required, 22–25 Nov, due out today from the Deluxe King room an arrival is assigned to: "Due out · Asante K."), Mr Tobi Ogunleye (in 307: on 24 Nov at 16:02 Chiamaka checked him in on his brother Femi's booking, Tunde reversed it at 16:20, Wrong booking, and Tobi's own booking went into 307 at 16:25; Femi's booking waits without a room). Four of today's arrivals checked in early (07:20–08:15), one into a dirty room (Waiting for room), one by Tunde without the ID photo (ID photo to add). Mrs Ngozi Okafor stayed at Kora Ikeja GRA in October (NIN ••••••6612 and an ID photo on file, checked out before Vento's folios), so her check-in reuses them. At Kora Ikeja GRA about ten guests in house, checked in by Ifeoma Nnadi, among them Mr Thomas Becker (German, business visa). ID photos are small generated placeholders, never real.
- **Guests:** Mr Daniel Mensah (Ghanaian, business traveller from Acme Energy), Ms Sarah Collins (British, books direct), the Okoro family (walk-in: Mr and Mrs Okoro and two children, Standard Queen 302).

## How each walkthrough is written
1. **Who, goal, device, stage**, and the screens involved (numbers from `docs/design/claude-design-prompt.md`).
2. **The walkthrough:** numbered steps. Each says what the person does, what they see, and what Vento does behind the scenes (locks, audit events, tax lines, business date, sync).
3. **What can go wrong:** the edge cases, and what the person sees when they happen.
4. **Targets:** time and clicks this journey must meet.
5. **Becomes tests:** the e2e journey and the key assertions.
6. **Open questions:** anything the walkthrough exposed that isn't decided yet.
