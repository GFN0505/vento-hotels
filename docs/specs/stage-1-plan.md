# Stage 1 plan: front office

- **Status:** approved (owner, 2026-11-26)
- **Goal (from `docs/PRODUCT.md`):** a pilot hotel runs its front desk without its old PMS: rooms, manual rates, reservations, tape chart, check-in/out, walk-ins, folios, payments, cashier shifts, corporate accounts with credit limits and settle-to-company, night audit, guest register, core reports, owner's daily report, data import.
- **Rule:** one brick = one spec = one pull request, in this order, each ending usable and tested on the demo seed. Everything sits behind the `front_desk` switch (decision 0021); the pilot gets it when brick 17 lands.

| # | Brick | Afterwards a person can… | Designs | Main risks | Lead |
|---|---|---|---|---|---|
| 0 | Hotels and companies ([spec](stage-1-hotels-and-companies.md)) | complete the hotel and company onboarding left bare, add, archive and restore hotels and companies, and let a GM change check-in and check-out times; finishes Stage 0's "set up a group and its hotels" | #25 SetProperty, SetEntities | first upload to object storage; no hotel without a company, no company archived while it owns one | backend + frontend |
| 1 | Room types and rooms ([spec](stage-1-room-types-and-rooms.md)) | set up 120 rooms in minutes with "Add rooms by floor" | #33, #19 rooms step, OnbHome | room count must never be typed; GM needs a new permission ⚑ | backend |
| 1b | The hotel switch scopes every page ([spec](stage-1-hotel-switch-scope.md)) | trust that every page shows the hotel chosen in the top bar (or every hotel, named on each row, with All hotels): Members, Devices, Permissions, Companies, Hotels, Home, Rooms; follow a link to one hotel's data and land on that hotel | Shell top bar, #1, #2, #25, #26, #33 | another hotel's rows never shown under the selected hotel's name; `propertyId` list filters checked on the server (404 outside access); Home's counts match the lists | frontend + backend |
| 2 | Rate plans and rates (manual) | create BAR, B&B, Non-refundable (BAR − 10%) and Corporate with seasons, meal plan, cancellation and deposit rules | #33 plan editor, #19 first rate | derived-plan maths in decimals; breakfast split between rooms and food ⚑ | distribution |
| 3 | Taxes, service charge, payment methods, FX rates | see VAT, Lagos consumption tax and service charge from versioned rules, set payment methods and today's CBN rate | #27, FX pattern | seed rates must be verified against the 2025 tax acts ⚑; foreign-currency settlement ⚑ | finance |
| 4 | Availability and new reservations | book a room type for dates with live "3 left", find and open reservations | #4, #5, reservations list | per-date row locks and the last-room concurrency test; overbooking limit 0 | backend |
| 5 | Approvals | get a GM's PIN on the same screen, or an approval in the inbox, for an over-limit discount | #22 approval prompt, #29 | nobody approves their own action; limits re-checked on the server | backend |
| 6 | Modify, cancel and no-show policy | change dates or type, cancel with the policy's penalty or a waiver | #31 modify/cancel | availability re-locked on every change; penalty waiver permission | backend |
| 7 | Tape chart, room moves and room status | see the house, drag to move or extend, mark rooms clean/dirty, put a room out of order with dates | #3, #31 room move | OOO changes inventory under the same lock; minimal room status pulled into Stage 1 ⚑ | frontend |
| 8 | Front desk lists, check-in, walk-in, registration | check in an arrival with ID/passport and do a walk-in in under 60 s | #30, #6, #21 registration card | encrypted, masked ID numbers (NDPA); legal registration fields ⚑; front desk PC shared or personal ⚑ | frontend |
| 8b | Prices include taxes by default ([spec](stage-1-tax-inclusive-default.md)) | type the hotel's all-in price list and quote it as is: new plans include VAT, consumption tax and service charge unless marked, every price says incl. or excl., totals show the taxes inside the price | #19, #33, #8, #5, #6, #3 | existing plans never converted; labels follow each plan, mixed pages say "unless marked" | distribution + frontend |
| 9 | Cashier shifts | open a shift with a float and close it with a blind count | #34 open/close | count can't be edited after submit; variance needs a reason | payments |
| 9b | Rooms left on the Rate calendar ([spec](stage-1-rooms-left.md)) | see how many rooms of each type are left on each night without starting a booking | #8 Rooms left row | the same figure as the tape chart and New reservation | frontend |
| 10 | Folios, payments, deposits, check-out | post charges, take cash/transfer/POS/card, hold deposits, split folios, settle and check out | #7, #31 post/pay/refund/transfer, #34 deposits held | append-only postings and tax lines; refund limits; key before a transfer is matched ⚑ | payments |
| 11 | Payment matching queue | match transfers and POS terminal payments to bank and terminal lines, see unmatched items ageing | #34 matching | statement import vs provider API ⚑ | payments |
| 11b | Paystack confirms desk payments ([spec](stage-1-paystack-desk-payments.md)) | show the guest a one-time Paystack transfer account or a card QR for the amount plus the guest's fee, and see the folio say "Confirmed by Paystack" seconds later with no reference typed and no manager; finance connects each company's own Paystack account | none (patterns: Take payment #31, folio #7, Settings › Payments #27) | record only after Paystack's verify, idempotent webhooks; secret keys encrypted and never shown; test mode refused on live hotels; surcharging the guest and tax on the fee to check against CBN rules and the 2025 tax acts ⚑; falls back to brick 10's manual forms offline or when Paystack is down | payments |
| 12 | Corporate accounts and city ledger | set Acme's credit limit and rate, route room charges, settle to company, print a statement | #10 corporate, #21 statement | credit check inside the settlement transaction; does it count open routed charges ⚑; invoice PDF vs e-invoicing ⚑ | payments (+ finance) |
| 13 | Night audit | close the day: checks, no-shows, room and tax charges, roll the business date | #15 | idempotent re-runs; exactly one room charge per stay per date | finance |
| 13b | [Check-in needs the stay covered](stage-1-stay-covered.md) | a guest gets a room only when the stay is paid (normally in full), on a corporate account with credit left, on a verified Paystack payment under way, or on Pay later approved by a GM or finance with a reason (named in the owner's report); otherwise "₦… not covered yet"; the same rule at check-in and walk-in as for extensions (owner, 30 Nov 2026) | none (patterns: Check-in #6, walk-in payment card, approvals) | an unconfirmed transfer claim doesn't count; approvals inside the check-in transaction | payments |
| 13c | [Past check-out on Departures](stage-1-late-check-out.md) | see who is still in the room after the hotel's check-out time ("Past 12:00" in amber, "n past check-out" on Departures and the Tonight strip) and check them out, extend or charge late check-out from the row (owner, 30 Nov 2026) | none (Front desk lists #30) | worked out on the server in the hotel's time zone and business date; nothing charged automatically | frontend |
| 14 | Group reservations and rooming list ([spec](stage-1-group-reservations.md)) | book 10 rooms for a wedding, add names later, one master folio | #32 | first candidate to slip if Stage 1 runs long | backend |
| 15 | [Guest register and core reports](stage-1-reports.md) | export the guest register for authorities; flash, arrivals/departures/in-house, shift, revenue, deposits held, ageing, no-shows, discounts | #35 report viewer, register | every register export logged with a reason | finance |
| 16 | [Owner's daily report and leakage view](stage-1-owner-report.md) | get the morning summary with exceptions and names | #20 | WhatsApp provider not chosen: email first ⚑ | finance |
| 17 | Data import ([spec](stage-1-data-import.md), built) | bring rooms, guests, companies, future reservations with deposits and city ledger opening balances from Excel or the old PMS, with undo | #23, #41 duplicates | imports go through the same services and locks; templates only, plans by hand, opening balances as of go-live (owner, 1 Dec 2026) | backend |

**Order notes.** 1b comes before every brick that adds a page, so reservations, the tape chart, folios, shifts and reports are built to the hotel-switch rule from their first commit (owner, 2026-11-26). 1–3 are setup and unblock everything that prices or counts rooms. 4 before 5: discounts within the limit work in 4, over-limit ones wait for 5. 9 before 10 so payments always land on an open shift. 13 needs 10 and 12. 15–16 read frozen night-audit data, so they follow 13. Import is last because it reuses every service before it; until then hotels use the builders.

**Stage 1 is done when** `front-desk-morning`, `night-audit`, `owner-morning` and `going-live` pass their Stage 1 steps, and golden-thread hops 1, 4, 8 and 9 pass. Room status board, discrepancy checks and work orders stay in Stage 2; the rates grid, channels and guest profiles beyond what check-in needs stay in Stage 4.

## ⚑ Owner decisions (from `docs/DOMAIN.md` and walkthrough open questions)
- **Brick 1 (decided 2026-11-26):** GMs set up rooms with a new `rooms.setup` permission.
- **Brick 7 (decided 2026-11-26):** minimal room status (clean or dirty, out of order with dates and reason) is in Stage 1.
- **Brick 3 and 10:** finance or legal confirms VAT and Lagos consumption tax under the 2025 acts before the pilot; and whether foreign guests settle in USD at the desk or in NGN at a set rate.
- **Brick 12:** Stage 1 city ledger = balances, credit limit and statements only, with invoices (and any e-invoicing) in Stage 5? And does the credit check count charges already routed to the company on open folios?
- **Brick 16:** owner's daily report by email first, WhatsApp once a provider is chosen. *Decided 1 Dec 2026:* sent right after each hotel's night audit, one email per hotel, to owners, group admins and GMs (finance reads the page); opening it isn't audited.
- Also needed before their bricks: is the front desk PC a shared PIN device (8); can keys be issued before a transfer is matched (10); POS terminal providers and matching method (11); the go-live business date and opening balances as-of date (13, 17; settled 1 Dec 2026); rate plan import and first legacy PMS format (17; settled 1 Dec 2026: no plan import, templates only).

**Demo-world conflicts to settle in the bricks that seed them:** the Okoro family (4 guests) in a 2-guest Standard Queen (brick 2/8); 25 Nov out-of-order rooms are 305 and 406 in the designs but only 503 in the walkthroughs ("85 of 119") (brick 7).

## Stage 1 close-out (1 Dec 2026)

Every brick above is merged, the last being brick 17 (PR #55). This check compares what's built with the "done when" rule: each walkthrough's Stage 1 steps and golden-thread hops 1, 4, 8 and 9. Paths are relative to `apps/api/src/` (API tests) and `apps/web/e2e/` (end-to-end specs).

**Verdict.** The code covers every Stage 1 step except owner-morning steps 3–4 and going-live's support access (gaps 2 and 3 below). Most steps are proved by the feature specs. The journey specs the walkthroughs name (`e2e/journeys/front-desk-morning.spec.ts`, `night-audit.spec.ts`, `owner-morning.spec.ts`, `going-live.spec.ts`, `golden-thread.spec.ts`) were never written, and a few built rules have no test. Stage 1 is done for the pilot once gap 1's small brick lands. The other gaps can move to later stages.

### Front desk morning (steps 1–12; the work order in step 6 is Stage 2)
| Step | Covered | Proof |
|---|---|---|
| 1 PIN sign-in | yes | `devices/devices.test.ts`, `devices.spec.ts` |
| 2 Open shift | yes | `cash/shifts.test.ts`, `cash/open.concurrency.test.ts`, `cash.spec.ts` |
| 3 Read the day | yes | `front-desk/list.test.ts`, `front-desk.spec.ts`, `reports.spec.ts` (register) |
| 4–5 Acme departure, split settlement | yes | `city-ledger/settle.test.ts`, `settle.concurrency.test.ts`, `city-ledger.spec.ts`, `check-out.spec.ts` |
| 6 Room move, 503 out of order | yes (work order link is Stage 2) | `rooms/out-of-order/out-of-order.test.ts`, `reservations/assign/*.test.ts`, `tape-chart.spec.ts` |
| 7 Walk-in, the Okoro family | yes | `reservations/check-in/*.test.ts`, `front-desk.spec.ts` ("books and checks in a walk-in") |
| 8 Discount above her limit | yes | `approvals/*.test.ts`, `approvals.spec.ts`, `reservations.spec.ts` |
| 9 Transfer and deposit (brick 10, 11b) | yes | `folios/folios.test.ts`, `paystack/paystack.test.ts`, `paystack.spec.ts`, `matching.spec.ts`, `stay-covered.spec.ts` |
| 10a 502 marked clean | yes | `rooms/status/status.test.ts`, `tape-chart.spec.ts` (offline) |
| 10–11 Mr Mensah: registration, folios, routing | yes | `reservations/check-in/check-in.test.ts`, `guests/registration/*.test.ts`, `corporate/booking.test.ts`, `front-desk.spec.ts` (foreign national) |
| 12 Blind count, close | yes | `cash/**/*.test.ts`, `cash.spec.ts` |

### Night audit (steps 1–5, 7, 9–15; step 6 is Stage 3, step 8 Stage 2)
| Step | Covered | Proof |
|---|---|---|
| 2 Checks with fix links | yes | `night-audit/night-audit.test.ts`, `night-audit.spec.ts` |
| 3–4 No-shows, waiver | yes | `reservations/change/change.test.ts`, `night-audit.spec.ts`, `modify-cancel.spec.ts` |
| 5 Departure not checked out | yes | `night-audit/night-audit.test.ts` |
| 7 Shift closed for Chiamaka | yes | `night-audit/night-audit.test.ts`, `night-audit.spec.ts` |
| 9, 12–14 Post, day close, roll | yes | `night-audit/night-audit.test.ts` (one charge per night, frozen close, two workers), `night-audit/runs.test.ts` (races, reconcile) |
| 10–11 Offline during the run | server side only | Resume is proved in `runs.test.ts`; no e2e takes the device offline mid-run (gap 1) |
| 15 Correction after audit | built, untested | `folio.correct_after_audit`, `folios/post.ts`, `approvals/kinds/folio-kinds.ts`; no test (gap 1) |

### Owner's morning (steps 1, 1b, 2, 3, 4, 6; step 5 is Stage 3, step 7 Stage 6)
| Step | Covered | Proof |
|---|---|---|
| 1 Report arrives (by email) | yes | `owner-report/owner-report.test.ts`, `owner-report/words.test.ts` |
| 1b Manager's flash | yes | `reports/reports.test.ts`, `reports.spec.ts` |
| 2 Full report | yes | `leakage.spec.ts` |
| 3 Quick turn | **no** | not built; brick 16 left quick turns "with their modules" (gap 2) |
| 4 Add note, "Asked Tunde" | **no** | out of brick 16's scope (gap 2) |
| 6 Acme's balance, ageing, statement | yes | `city-ledger/invoices.test.ts`, `seed/demo.test.ts` (ageing), `city-ledger.spec.ts` (statement) |

### Going live (steps 1–14)
| Step | Covered | Proof |
|---|---|---|
| 1 Create the group | yes | `onboarding.spec.ts`, `tenancy/tenancy.test.ts` |
| 2 Invite Tunde, support access | invite yes, **support access no** | `team.spec.ts`; no support access (gap 3) |
| 3 Rooms by floor, Mark inspected | yes | `rooms/room-batch.test.ts`, `rooms/rooms.test.ts`, `rooms.spec.ts` |
| 4 Rate plans by hand | yes | `rates/plans.test.ts`, `rates.spec.ts` |
| 5–9 Guests, companies, opening balances, undo, future reservations | yes | `imports/data/data-import.test.ts`, `data-import.spec.ts` |
| 10–11 Devices, staff and PINs | yes; a revoked device's queued commands aren't tested | `devices/devices.test.ts`, `devices.spec.ts`, `team.spec.ts` (gap 1) |
| 12 Parallel run (date follows the calendar) | yes | `night-audit/night-audit.test.ts` ("follows the calendar from 06:00") |
| 13 Go-live at the first audit | built, untested | `live_since` and the imported balances brought forward (`night-audit/roll.ts`); no test (gap 1) |
| 14 First week | yes | the steps above |

### Golden thread
| Hop | Covered | Proof |
|---|---|---|
| 1 Acme booking | yes | `corporate/booking.test.ts`, `imports/data/data-import.test.ts`, `seed/demo.test.ts`, `city-ledger.spec.ts` |
| 4 Check-in with routing | yes | `reservations/check-in/check-in.test.ts`, `corporate/booking.test.ts`, `front-desk.spec.ts` |
| 8 Night audit, one charge per night to Folio B | yes | `night-audit/night-audit.test.ts`, `night-audit/runs.test.ts` |
| 9 Check-out settles to Acme | yes, on Mr Ajibola's stay | `city-ledger/settle*.test.ts`, `city-ledger/invoices.test.ts`, `city-ledger.spec.ts` |

`e2e/journeys/golden-thread.spec.ts` doesn't exist, so no single test follows Mr Mensah's own stay from hop to hop.

### Gaps and recommendations
*Decided (owner, 1 Dec 2026):* every recommendation below and under *Pending*, as written.

1. **Journey tests (small fix brick, before Stage 2's first brick).** Write `e2e/journeys/golden-thread.spec.ts` with hops 1, 4, 8 and 9 running on Mr Mensah's stay and the other hops as `test.fixme`. Add the four untested rules: a correction after audit (night-audit step 15), the first audit setting `live_since` and bringing forward the imported balances (going-live step 13), a device offline mid-run catching up (night-audit 10–11), and a revoked device's queued commands rejected (going-live 10). Don't copy the feature specs into four journey specs. Change each walkthrough's **Becomes tests** to name the feature specs that already prove it. Lead: tester. *Done (PR #57, merged 2 Dec 2026):* the golden thread runs hops 1, 4, 8 and 9; the four rules are tested; the walkthroughs name their feature specs. One bug was fixed: imported city ledger opening invoices now reach the first day close.
2. **Quick turns and owner's notes (move to Stage 2).** Part of a quick turn is "re-made without a check-out", which needs housekeeping's data. Notes and "Asked Tunde" use the same notify-and-resolve pattern as room discrepancies. Both go into Stage 2 (see `stage-2-plan.md`).
3. **Support access (move to Stage 6).** Going-live step 2 is the support console from *Running Vento as a business* (Stage 6). Until then a Vento specialist helps as an invited member. Update the walkthrough's Stage note to say so.
4. **Security items in the polish backlog (pre-pilot security audit, not the polish pass).** Brick 8's list includes the upload body read before the session check, a replayed check-in answered before the hotel scope check, PNG and WebP metadata kept, and no rate limit on Reveal. The **security** agent should check these with its pre-release audit before a pilot goes live.
5. **Before the pilot, outside the code:** deploy to Contabo (`docs/ops/deploy.md`), finance or legal verifies VAT and Lagos consumption tax, and a lawyer checks the registration fields (both seeded To verify).

### Pending, by plan
- **Polish backlog** ([polish-backlog.md](polish-backlog.md)): 116 polish findings from bricks 2–14 (none yet from 13c and 15–17), waiting for one polish pass. *Where:* near the end of the release plan, beside the role homes (owner, 26 Nov 2026), after Stage 5 and before Stage 6's final design pass. The security items in gap 4 come out first. Stage 2 reviews keep adding to the list.
- **World-class role homes** ([research](../research/role-homes.md), §6 build order): Stage 0 built the shape. Today Home shows placeholders for front desk and GM figures. *Where:* the full world-class pass stays near the end (research step 6, Stage 6), as the owner asked. Each stage feeds its own figures in as it lands: step 2 (housekeeping supervisor, attendant, maintenance, discrepancies on the GM home) is the last Stage 2 brick. *Decided (owner, 1 Dec 2026):* step 1 (real front desk and GM figures, the owner's exceptions strip, one summary endpoint per role) is small. It should land before a pilot hotel opens Vento every morning, so it doesn't open on placeholders. It is a small brick after the journey tests brick (gap 1), before Stage 2's brick 1. *Done (PR #58, merged 2 Dec 2026):* front desk and GM figures, the owner's exceptions strip and group figures on Home.
