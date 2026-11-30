# Folios, payments, deposits and check-out

- **Status:** built (Stage 1 brick 10, 2026-11-28; owner answered the four open questions on 2026-11-28, each with the recommended answer; ⚑ still marks where they apply)
- **Stage:** 1 (brick 10 of the plan in [stage-1-plan.md](stage-1-plan.md)). Depends on brick 3 (tax function `taxLines`, `quoteTaxLines`, `rulesByNight`, payment methods, bank accounts, POS terminals, FX rates and `fxRateFor`), brick 8b (prices include taxes by default, decision 0032), brick 4 (reservations, deposit due), brick 5 (approvals: this brick registers three kinds), brick 6 (penalties `to_charge`, waivers, the change service for an early departure), brick 7 (room status service: the room set dirty at check-out), brick 8 (check-in, walk-in, In house and Departures lists), brick 9 (cashier shifts: every payment and cash refund lands on the taker's open shift; `expectedFor` gains its query). Feeds brick 11 (transfers and POS payments carry the references matching needs), brick 12 (company folios, routing, settle to city ledger, invoices), brick 13 (night audit posts room nights with the same unique key, so it never double-charges), brick 15 (deposits held, revenue by department and payment method, cashier / shift report), brick 16 (new exceptions), brick 17 (deposits held imported as opening balances).
- **Module:** Reservations & Front Desk (`docs/PRODUCT.md` module 1: folios, payments, deposits, check-out) with Finance (module 7: cash integrity).
- **Walkthroughs:** `front-desk-morning.md` steps 4–5, 9, 11, 13 and "What can go wrong", "Targets", "Becomes tests"; `guest-stay.md` (deposit, check-out); `night-audit.md` step 3 (penalty posted from the deposit); `owner-morning.md` (new exception lines); demo world in `docs/journeys/README.md`. All listed under "Changes needed in walkthroughs" (this agent writes only under `docs/specs/`).
- **Screens:** Folio and check-out (#7: `Folio.dc.html` with props `dialog` (void) and `audit` (audit trail), `FolioDark`, `FolioMobile`, `FolioBefore`, `FolioAfter`, `FolioAuditAfter`); front desk dialogs (#31: `DlgPostCharge`, `DlgPayment`, `DlgPaymentDark`, `DlgRefund`, `DlgTransfer`, each with a 390px `…M` version); Deposits held (#34: `Cash.dc.html` view `deposits`, shown by `CashDeposits` and `CashDepositsM`, states loading, empty, error, offline). Changed: Front desk lists (#30: Departures gains Check out and balance), Walk-in (#6: the Payment card), Reservation detail (#5: Deposit card and Folio link), Cancel and no-show (#31: Deposit held row). Not this brick: payment matching (`Cash` view `matching`, brick 11), Acme's Settle to company and credit meter (brick 12), `GuestFolio` (guest app, Stage 4), `BookingCheckout` (booking engine, Stage 4).
- **Decisions:** `0004-money-folios-and-ledger.md` (append-only postings with stored tax lines; the `vento_forbid_update_delete()` trigger on every new money table), `0006-business-date-and-night-audit.md`, `0008-permission-limits-approvals-audit.md`, `0009-offline-first-operations.md` (payments with a reference are on the allow-list), `0021-feature-switches.md` (behind `front_desk`), `0027-approvals.md` (three new kinds), `0032-prices-include-taxes-by-default.md`. **New record proposed with the build: 0033 · Room nights post once per stay night** (the unique key that lets check-out post them now and night audit take over in brick 13).

## Problem
Today the desk knows who is in house but not what they owe. Charges live on paper vouchers, a cash deposit for extras is a note in a drawer, a transfer is a screenshot on the agent's phone, and the bill at check-out is added up by hand while the guest waits for a taxi. That is where money leaks: a voucher that never gets keyed, a charge quietly deleted, a deposit that "was refunded", a fake transfer alert that lets a guest leave without paying, a dollar note converted at whatever rate the cashier chooses. The desk needs one bill per payer for each stay, where every charge carries its taxes, every naira received lands on a named cashier's shift with its reference, nothing is ever edited or deleted (only reversed with a reason and a name), and a guest can't leave until the bill is settled.

## Persona and job
- **Front desk agent** (Chiamaka Eze, FD-VI-01, PIN session, keyboard first): posts desk charges (laundry, late check-out, extra bed) a few times an hour; takes a deposit or payment at most check-ins and walk-ins (20–40 a day); checks out 15–25 guests a day, most between 07:00 and 12:00 with a queue. Target: a check-out with two payment methods in under 90 seconds.
- **Night auditor** (Ibrahim Musa): takes late payments and early-morning check-outs on his shift; reads balances of in-house guests.
- **GM** (Tunde Bello): confirms a transfer has reached the account before a guest leaves, approves refunds and voids beyond the desk's rights, reverses a mistaken check-out; from his phone through the approvals inbox, or with his PIN at the desk.
- **Finance** (Kunle Ade): reads deposits held, decides refunds above the GM's limit, corrects postings from closed business dates (from brick 13), enters a market FX rate when he decides one applies.
- **Owner** (Mrs Adaeze Okafor): next morning, every void, refund, correction, unpaid walk-in, reversed check-out and market-rate payment, with names (brick 16).

## Success looks like
- **Post a charge in 3 clicks** after typing (P → pick charge → Post ₦8,000.00), under 15 seconds.
- **Take a payment in 2 clicks** after typing the reference (Take payment → Take ₦14,500.00 by POS).
- **Check out a settled guest in 2 clicks** (Check out → Check out Room 405); with one split payment in under 90 seconds (timed e2e).
- **Zero** updates or deletes on postings, tax lines and payments (database trigger; raw-SQL test); every correction is a linked reversal with a reason and a name.
- **Zero** room nights charged twice: one active room-night posting per stay night (partial unique index; check-out and night audit both use it; race test).
- **Zero** payments without a shift (NOT NULL, except transfer refunds, below), and zero payments on a shift that isn't `open` (checked under the shift lock).
- **Zero** transfer or POS references used twice in the group (unique index per method), so one transfer alert can't pay two bills.
- **Zero** check-outs with a balance other than ₦0.00 on any folio.
- Every folio's tax lines sum with its net to the posted gross to the kobo (property tests over `taxLines`, inclusive and exclusive).
- Every void, refund, correction, unpaid walk-in, check-out reversal and market-rate payment at a live hotel is in the owner's daily report with names and amounts.

## User flow
Kora Victoria Island, Wednesday 25 Nov 2026, business date 25 Nov 2026. Illustrative taxes (brick 3, To verify): service charge 10%, VAT 7.5%, Lagos consumption tax 5%; prices include taxes (brick 8b), so ₦150,000.00 = Room ₦122,448.98 + service charge ₦12,244.90 + VAT ₦9,183.67 + consumption tax ₦6,122.45. Chiamaka's shift 1 is open on Desk 1. FX US$1 = ₦1,620.00 (CBN, 25 Nov 2026).

**A. Post a charge (Chiamaka, 3 clicks after typing).** Mrs Claire Dubois (in house, 24–26 Nov) sends laundry.
1. From In house, **Open** on her row, then the **Folio** tab of the reservation (or ⌘K "Folio 2xx"). Header: "Claire Dubois · Room 2xx · Deluxe King · 24–26 Nov 2026 · 2 nights · VI-2611-…", balance large. Tabs **Folio A · Guest** and **Folio B · Lumière SARL**.
2. **Post charge** (P) (click 1). Dialog "Post charge · Folio A". **Charge** picker (click 2): Laundry. **Qty** 1, **Price incl. taxes** ₦8,000.00 (typed), **Reference** LDR-1882 (optional). Preview: "Laundry ₦7,441.86 · VAT 7.5% ₦558.14 · Posts to Folio A ₦8,000.00".
3. **Post ₦8,000.00** (↵) (click 3). Toast "₦8,000.00 posted to Room 2xx · Undo". Undo (8 seconds) writes the reversal with reason "Undone"; after that it's a void.

**B. Take a payment (2 clicks after typing).** Mr Kwame Asante (405, due out) settles his extras.
1. On Folio A, **Take payment** (T) (click 1). "Take payment · Folio A · balance ₦14,500.00". Method pills from the hotel's methods (Cash ₦, Cash US$, Cash £, Bank transfer, POS terminal); the last used at this desk is preselected (POS terminal · Moniepoint · Desk 1). Amount prefilled with the balance. **RRN** typed from the slip: 412038877195.
2. **Take ₦14,500.00 by POS** (↵) (click 2). Toast "₦14,500.00 taken · POS · Moniepoint · Desk 1". The posting shows indented: "Payment · POS terminal · Moniepoint · Desk 1 · RRN 412038877195 · Chiamaka Eze · shift 1".
   - *Dollars instead:* he hands over $10.00. Method **Cash US$**, amount $10.00: "≈ ₦16,200.00 at ₦1,620/$, CBN, 25 Nov 2026 · Change to give ₦1,700.00". **Take $10.00 · give ₦1,700.00 change**.

**C. Check out (Chiamaka, 07:40, 2 clicks when settled).** Departures shows Mr Asante: "405 · Due out · Balance ₦14,500.00".
1. **Check out** (O) on his row (click 1). Sheet "Check out · Kwame Asante · Room 405 · 22–25 Nov 2026 · 3 nights". Step **Room nights**: "3 nights to post: 22, 23, 24 Nov · ₦450,000.00 · posted now to Folio A" (until night audit exists, brick 13). Step **Settle**: one row per folio with its balance after the nights are posted: Folio A ₦14,500.00 → **Take payment** inline (as B, without leaving the sheet). Folio B (none here).
2. **Transfer not confirmed ⚑:** his ₦450,000.00 transfer of 24 Nov (ref 100004251124…) shows amber "Not confirmed in the bank yet". **Ask to confirm** → brick 5's prompt, kind `transfer_confirmation`: Tunde checks the Zenith app on his phone, opens the request in his inbox and confirms with his PIN ("Confirmed by Tunde Bello at 07:42"). (At the desk: Tunde taps his name, enters his PIN, **Confirm transfer received**.)
3. All folios ₦0.00 and the transfer confirmed: **Check out Room 405** (↵) (click 2). Toast "Kwame Asante checked out of 405". 405 turns **Dirty** ("Set by check-out · Chiamaka Eze"); Departures moves him to "Checked out today"; folio status **Settled**; **Print folio** (A4) offered.

**D. Split folio and moving a charge.** Mrs Dubois' employer pays her room; she pays her extras.
1. At check-in (or later, on the Folio tab), **Add folio B** with payer name "Lumière SARL" (1 field). Room nights post to Folio A by default; **Room nights to** "Folio B" is a one-time choice on the folio header (stored on the stay; brick 12 turns this into company routing).
2. A charge posted to the wrong folio: on its row, **Move to Folio B** (or select rows, **Move charges**). Dialog "Move to Folio B · Lumière SARL": the rows ticked with their amounts, **Reason (required)** pills "Company pays", "Guest request", "Posted to wrong folio". **Move 1 charge** (↵). Folio A shows the reversal "Moved to Folio B"; Folio B the same line "Moved from Folio A", same tax lines.

**E. A deposit before arrival (Chiamaka on the phone, 2 clicks).** Mrs Ngozi Okafor (arriving 25 Nov) transfers ₦150,000.00 against her deposit due.
1. Reservation detail, **Deposit** card: "Deposit due ₦150,000.00 by 23 Nov · ₦0.00 received" → **Take deposit** (click 1): the same payment dialog on the reservation's Folio A (created now if it doesn't exist).
2. Bank transfer, ₦150,000.00, session reference typed, **Take ₦150,000.00 by transfer** (click 2). The card reads "Deposit received ₦150,000.00 · transfer · not confirmed in the bank yet". At check-in the folio is already there with ₦150,000.00 credit: nothing to move.

**F. A cancelled booking's deposit (Tunde, Cash › Deposits held).** Mr Kola Shittu cancelled after his deadline; brick 6's first-night penalty ₦150,000.00 was posted to his Folio A against his ₦183,750.00 deposit, leaving ₦33,750.00 credit.
1. **Cash › Deposits held**: "Held ₦… · 3 bookings"; his row "cancelled · ₦33,750.00 · POS terminal · 1 day" with **Refund or forfeit** (click 1).
2. Refund: **Refund ₦33,750.00 in cash** from Tunde's own open shift, or **by bank transfer** (guest's bank, account last 4, account name, transfer reference once sent); reason. Within Tunde's ₦100,000.00 limit: **Refund ₦33,750.00**. Or **Forfeit ₦33,750.00** with a reason (posts it as a forfeited-deposit charge).

## Acceptance criteria

### Main path
**What this brick delivers**
1. **Folios** per stay (A, and an optional B), with postings, tax lines, balance and the audit trail.
2. **Post charge** from a fixed list of desk charges; **void** and **post-audit correction** as reversals; **Undo** for 8 seconds.
3. **Take payment** (cash in naira or foreign currency, bank transfer, POS terminal), split across up to 3 methods in one step, on the taker's open shift; **void a payment** while its shift is open.
4. **Deposits** on a reservation before arrival; **Deposits held** page; refund or forfeit of a cancelled or no-show booking's credit.
5. **Refunds** with limits per role and approval above them.
6. **Move postings** between a stay's folios.
7. **Room nights** posted at check-out (until brick 13), **penalties** posted (brick 6's `to_charge`).
8. **Check-out** (settle every folio to ₦0.00, room dirty, stay `checked_out`), early check-out, **reverse check-out** the same business date.
9. The walk-in's **Payment card**; Departures' **Check out** and balance; the cashier shift's expected totals from payments.
10. Three approval kinds, the offline allow-list entry for payments, the demo seed and the owner's review steps.

**Folios**
- A **folio** belongs to a stay (and its reservation) at a hotel. **Folio A** always exists once the stay has any posting; created on first use (deposit, check-in, first charge) in the posting's transaction. **Folio B** is added by hand with a **payer name** (up to 60 characters, e.g. "Lumière SARL", "Mr Okafor"); at most two folios per stay in Stage 1 (company folios with brick 12, master folios with brick 14). Shown as "Folio A · Guest" and "Folio B · {payer}". Folio number `{reservation number}-A`.
- **Status** `open → settled` (at check-out, balance ₦0.00) `→ closed` (when night audit closes the check-out's business date, brick 13). A settled folio takes no new postings in this brick (late charges after check-out: Out of scope).
- **Balance** = the sum of its postings (charges positive, payments negative, refunds positive, reversals the negative of their original), derived, never stored. Shown large, rose when owed ("Balance ₦14,500.00 · Take payment"), emerald at ₦0.00 ("Settled"), and "Credit ₦30,000.00" when negative.
- **Due at check-out** (header line, before brick 13): balance + room nights not yet posted, priced from the stay's sold nightly prices with the tax rules in force on each night ("Plus 3 room nights to post at check-out ₦450,000.00 · Due at check-out ₦464,500.00"). Payments taken in advance (common for walk-ins) show as credit until then.
- **Postings list** in business-date order, then time: Business date · Description · Department · By · Amount (gross, `tabular-nums`). Each charge expands to its breakdown: net, each tax line (service charge, VAT, state taxes, in brick 3's order), and the rounding line when it isn't ₦0.00 ("Includes"). Payments are indented and muted ("Payment · Transfer · Ref 100004…1234 · Chiamaka Eze · shift 1 · Not confirmed"). Reversed postings are struck through with the reversal beneath ("Void · Posted to wrong room · Chiamaka Eze · 09:40"); **Show voids** pill hides or shows them (hidden by default, count shown). Footer per folio: "Charges ₦…", "Includes service charge ₦… · VAT ₦… · Lagos consumption tax ₦…", "Payments ₦…", **Balance**.
- **Audit trail** sheet (design): every event on the folio with who, device, time, reason, approver; filters All, Money, Approvals. No export here.
- **Print folio:** an A4 browser print layout ⚑ (Open question 4): hotel, owning company (legal name, RC, TIN), guest name, room, stay, folio letter and payer, postings with their tax breakdown, payments with method and masked reference, totals per tax, balance, "Printed 25 Nov 2026 07:41 by Chiamaka Eze · FD-VI-01". Titled **"Guest folio"**, never "invoice" or "receipt"; no number sequence (invoices are brick 12). Printing writes `folio.printed`.
- **Phone (below `md`):** the header and balance, folio tabs as a segmented control, postings as rows with amounts, sticky **Post charge · Take payment** bar; dialogs become bottom sheets (the `…M` designs). 375px with no sideways scroll; targets ≥ 44px.

**Post charge** (`folio.post`)
- **Charge** from a fixed list in `@vento/shared` (`DESK_CHARGES`), each with its department and tax category; no setup screen in Stage 1:
  | Charge | Department | Tax category |
  |---|---|---|
  | Laundry | laundry | laundry |
  | Minibar | beverage | beverage |
  | Food and drinks (room service, desk) | food | food |
  | Early check-in | rooms | accommodation |
  | Late check-out | rooms | accommodation |
  | Extra bed | rooms | accommodation |
  | Airport transfer | other_operated | other |
  | Damage or loss | other_operated | other |
  | Other (description required) | other_operated | other |
- **Qty** (1–99, whole), **Price incl. taxes** (₦0.01–₦9,999,999.99 per unit; prices include taxes, as the hotel quotes them, decision 0032), **Description** (optional except for Other, up to 80 characters), **Reference** (optional, up to 30, e.g. a laundry docket). The preview uses `quoteTaxLines` with the rules in force on the business date; the server recomputes and stores its own.
- **Folio:** the open tab's folio (A by default).
- Only on a stay that is `confirmed` (deposit folio) or `checked_in`, on a folio that is `open`.
- **Undo** (8 seconds, the poster only): writes the reversal with reason "Undone"; not an exception.

**Void and correction** (reversals, never edits)
- **Void** on any charge or payment of an open folio: a confirm with the amount and a required reason (pills "Posted to wrong room", "Posted to wrong folio", "Duplicate", "Guest disputes charge", "Other" with text): "Void ₦8,000.00 Laundry on Room 2xx? It stays on the folio struck through, with the reversal, your name and reason." → **Void charge**.
- Writes one reversal posting linked to the original (`reversesId`), the original's tax lines copied negated, on the **current business date**. A posting is reversed at most once (unique index on `reversesId`).
- **Same business date** as the original: `folio.void` (front desk only their own postings; GM, finance, owner / group admin any).
- **An earlier business date** (after night audit, brick 13): a **correction**, `folio.correct` (finance, owner / group admin). The dialog says "Posted on 24 Nov 2026, before last night's audit. This is a correction."
- Without the right one, **Ask for approval** (kind `posting_void`) to someone who has it.
- **Payments:** voiding a payment is allowed only while its shift is `open` (the reversal lands on the same shift, so the drawer's expected falls back), and only by the taker or someone with `folio.void` (GM, finance, owner); once the shift is counted, a payment taken in error is a **refund** ("Shift 1 was counted at 14:46. Refund the guest instead.").
- **Room nights and penalties** can't be voided here: a room night is corrected by a correction (finance) or, for a penalty, by brick 6's **Waive penalty**, which now writes the reversal (with `penalty.waive` or a `penalty_waiver` approval; the penalty becomes `waived`).

**Take payment** (`payment.take`, an open shift of your own at this hotel)
- **Without an open shift:** "Open a shift to take payments." → **Open cashier shift** (brick 9). Shift elsewhere: "Your shift 1 is open at Kora Ikeja GRA. Payments here need a shift here."
- **Up to 3 lines** in one step (design's **Add method**, ⇧A), each: method and amount; the dialog shows Paying, Balance after. One confirm, one transaction; the button names it: "Take ₦92,487.50", "Take $40.00 + ₦27,687.50".
- **Methods** are the hotel's methods that are on (brick 3); city ledger isn't offered until brick 12; online card isn't offered (Stage 4).
  - **Cash ₦:** amount; **Tendered** (optional) shows "Change to give ₦1,700.00". The payment is the amount applied; change never goes on the folio.
  - **Cash in US$, £ or €** (when ticked for the hotel): the foreign amount tendered; the rate is the hotel's latest CBN rate dated on or before the business date (`fxRateFor`), shown with its date and age ("at ₦1,620/$, CBN, 25 Nov 2026"; amber when older than 1 day: "Rate is from 23 Nov 2026"). No rate: "There's no US$ rate yet. Ask your GM to enter today's FX rates." The NGN applied = foreign × rate, rounded half-up once; if that is more than the balance, the naira difference is **change given in naira** from the drawer ("Change to give ₦1,700.00"). Stored: currency, foreign amount, rate, source, rate date, NGN applied, NGN change.
  - **Market rate (brick 3 Decision 3):** when finance has entered a `market` rate for the date, a segmented choice "CBN official ₦1,620.00 / Market ₦1,655.00 · reason needed"; choosing it needs a reason and raises the market-rate exception. Finance enters market rates on Settings › FX rates (`finance.setup`, reason required).
  - **Bank transfer:** amount, currency (NGN, or the currency of another active bank account of the owning company), **Session reference** (required, 6–40 letters or digits; hint "From the guest's transfer receipt or the bank alert"), **Sender name** (optional, helps brick 11). Paid into: the hotel's guest transfer account (shown, not chosen; a USD transfer goes to the company's USD account). Status **Not confirmed** until confirmed (below) or matched (brick 11).
  - **POS terminal (card at the desk):** terminal (the hotel's active terminals; default the one at the drawer of the taker's shift, else the last used at this desk), amount (NGN), **RRN** (required, 12 digits, from the slip). No card number, expiry, name or last digits are asked for or stored: the slip stays in the drawer for the count.
- **References are unique** in the group per method (transfer session reference; terminal + RRN): "Reference 100004…1234 was already recorded on VI-2611-0455 (₦183,750.00, 24 Nov). Check the receipt." (`REFERENCE_USED`). One transfer pays one folio; if it covers two, the extra stays as credit and the payment is moved (whole) or the rest is settled from that credit.
- **Overpayment** by transfer or POS is allowed and leaves credit ("Credit ₦5,000.00 after this payment"); by cash it gives change.
- **On take, in one transaction:** lock order below; shift `open` and the taker's; folio `open`; references unused; FX rate looked up on the server (the client's preview is never trusted); payment rows and payment postings written; audit events. Toasts "₦14,500.00 taken · POS · Moniepoint · Desk 1" / "$10.00 taken · ₦1,700.00 change".
- Idempotent per key and client-made posting ids; a double press returns the same payment.
- **Nothing shows a running total for the shift** (brick 9's blind count): the folio shows each payment's shift number, never "your takings today".

**Transfers not confirmed** ⚑ (Open question 1)
- A bank transfer recorded at the desk is **Not confirmed** (amber) until someone checks it reached the account. **Confirm received** (`payment.confirm_transfer`: GM, finance, owner / group admin) on the payment row: "Confirm ₦450,000.00 from Kwame Asante reached Zenith Bank ••••4471? Ref 100004…1234 · 24 Nov · taken by Tunde Bello. Check your bank app or statement first." → **Confirm transfer received**. Nobody confirms a transfer they took themselves (`SELF_CONFIRM`).
- Others **Ask to confirm** (approval kind `transfer_confirmation`, brick 5's prompt and inbox), bound to the payment.
- **Check-in is allowed** with transfers not confirmed (the guest is in the building and the stay can still be settled). **Check-out is refused** while a payment that brings a folio to ₦0.00 includes a transfer not confirmed: "₦450,000.00 transfer isn't confirmed in the bank yet. Ask Tunde to confirm it, or take another payment." with **Ask to confirm**.
- Brick 11 adds **Matched** (to a bank line) and makes matching confirm it; until then the confirmation is a named human check.
- Transfers not confirmed after 1 business date are listed on Deposits held and the folio, and from brick 11 in the matching queue; brick 16 reports transfers not confirmed or matched after 3 days.

**Deposits**
- A deposit is a payment on the reservation's Folio A before check-in (created on first payment), from the reservation detail's **Deposit** card: "Deposit due ₦150,000.00 by 23 Nov · ₦0.00 received" → **Take deposit**. The card shows received, method, confirmation state; deposit due is met when payments ≥ due (derived; no new status).
- At check-in nothing moves: the folio is the stay's Folio A with its credit. The check-in sheet's aside shows "Deposit ₦150,000.00 received · Credit on Folio A".
- **Cancel and no-show (brick 6, changed):** the dialog adds a **Deposit held** row; the penalty is **posted** in the cancel or no-show transaction as a charge on Folio A (penalty `charged`); the deposit pays it automatically because both are on the folio. What's left: "₦33,750.00 credit stays on the booking · Refund or forfeit it from Deposits held."
- **Penalties already `to_charge`** when this brick deploys are posted by a one-time step on deploy, on each hotel's current business date with `serviceDate` = the penalty's date (pre-go-live data only; the demo seed re-runs).
- **Penalty tax treatment:** posted as charge `cancellation_penalty` (department rooms), gross = the amount the guest was told, taxes backed out with the tax category `accommodation` ⚑ legal check (below); the category is data on the charge code, not code.
- **Forfeit** (`deposit.forfeit`: GM, finance, owner / group admin), reason required: posts a `deposit_forfeited` charge equal to the credit, same tax treatment as penalties (legal check). Only on cancelled or no-show reservations.

**Deposits held** (Cash › **Deposits held** tab, a hotel page; design #34)
- Every folio with credit (balance < ₦0.00) whose stay isn't `checked_in` or `checked_out`: upcoming bookings, cancelled and no-show ones.
- Header "Deposits held · Kora Victoria Island · money received for stays not yet started · not revenue until applied". Stat cards: **Held** (total, count), **0–30 days**, **31–90 days**, **Over 90 days** (age from the first payment's business date).
- Table: Booking · Guest · Arrival ("2 Dec", "cancelled", "no-show 14 Aug") · Held · Paid by (method; "Transfer · not confirmed") · Age (amber 31–90, rose over 90) · action: **Open** (upcoming) or **Refund or forfeit** (cancelled, no-show). Pills **All**, **Needs a decision** (cancelled and no-show). Server-paginated, 50 a page.
- Read with `leakage.view`, `payment.take` or `RESERVATION_READERS`. No export here (the Deposits held report is brick 15).
- Changes from the design: **Apply** goes (a deposit is already on the stay's folio and applies itself at check-in); **Export** waits for brick 15; "Paystack" can't appear until Stage 4.

**Refund** (`payment.refund`, limit `amount_ngn`)
- From a folio with credit (balance < ₦0.00), up to the credit: "Refund · VI-2611-0419 · credit ₦45,000.00". **Amount**, **Method**: **Cash ₦** (from the refunder's own open shift: the drawer pays it, so the shift's expected cash falls) or **Bank transfer to guest** (guest's bank, account last 4, account name, **Transfer reference** once sent; not on a shift: the hotel's bank pays it). **Original payment** (pick the payment being returned; shown with its reference). **Reason** (required: "Double payment", "Overcharge", "Cancellation", "Unused deposit", "Early check-out", "Other").
- **Limits ⚑ (Open question 3):** front desk ≤ ₦20,000, cashier ≤ ₦20,000, GM ≤ ₦100,000, finance any, owner / group admin any; measured in naira per business date: the refunds this person gave at this hotel today plus this one (review, 28 Nov 2026: per refund could be got round by splitting one into several), and the approval covers that total. Over the limit: **Ask for approval · ₦45,000.00** (kind `refund`), approvers with a higher limit, never the requester; the approver's PIN here or the inbox. "₦45,000.00 is over your ₦20,000.00 refund limit. A manager can approve it here."
- A refund can't take a folio above ₦0.00 ("You can refund up to the ₦33,750.00 credit."); foreign cash isn't refunded in foreign currency (naira only in Stage 1).
- Writes a payment row (direction out) and a refund posting; audited; an exception (every refund, not only over-limit ones).

**Move postings between a stay's folios** (`folio.post`)
- On an open folio: **Move to Folio B** on a row, or tick rows and **Move charges**. Payments can be moved too (a deposit on A paying B). Reason required. Writes, per row, a reversal on the source (linked, "Moved to Folio B") and a copy on the target (linked by `movedFromId`, same tax lines, same business date as the move). Both folios `open`. Not an exception (audited): the payer changes, not the money.
- Only between folios of the **same stay**. To another guest's room, or to a company: brick 12.

**Room nights** (until night audit, brick 13)
- Each stay night is charged **once**, as one posting: charge `room_night` (department rooms; the meal allocation part as a second line, charge `meal_allocation`, department food, category food, as brick 2 defines), gross = the night's sold price on an inclusive plan (or sold price + tax lines on an exclusive one), taxes from the rules in force **on the night's date** (`rulesByNight`), `stayNightId` set.
- **A partial unique index** on `room_night_charges.stayNightId` (unreversed charges only, Data model) makes a second charge for the same night impossible. Brick 13's audit posts each night on its business date through the same function; check-out then finds nothing left to post. That is the handover, and nothing double-charges.
- **In this brick, check-out posts every night of the stay not yet posted**, on the check-out's business date, with `serviceDate` = the night. (Before brick 13 there's no audit, and nothing goes live before brick 17, so revenue on the wrong business date can't reach a live report.)
- Folio for room nights: A, or B when the stay's **Room nights to** says B.
- A room night is never posted ahead (no prepaying nights as charges): payments in advance are credit.

**Check-out** (`stay.check_out`)
- From Departures (**Check out**, O), the In house row menu, the reservation detail and the folio. Departures rows gain **Balance** ("₦14,500.00", "Settled", "Credit ₦5,000.00") and the **Check out** button; a **Checked out today** section.
- **Sheet** (stepped, design #7's aside as steps): **Room nights** (what will post, by night) → **Settle** (each folio's balance after them; inline Take payment, Refund the credit, Move; transfers not confirmed with Ask to confirm) → **Check out Room 405**. A settled stay opens straight on the last step (2 clicks).
- **On check-out, in one transaction:** room nights posted; every folio's balance ₦0.00 exactly; no transfer not confirmed among its payments ⚑; stay and reservation `checked_out` with who, when, device, business date; folios `settled`; the room set **dirty** through the room status service (`source: 'check_out'`) on its row lock. Toast "Kwame Asante checked out of 405". No Undo (money settled); a mistake is a **reverse check-out**.
- **Early check-out** (departure after the business date): the sheet says "Leaving early: 26 and 27 Nov will be released." and the transaction shortens the stay to depart on the business date through brick 6's change service (inventory released under its locks; a late-change penalty from the stay's terms is shown and posted, waivable as brick 6). Nights from the business date on are never posted.
- **Leaving on the arrival day** (departure would equal arrival): one night is charged (Day use isn't in Stage 1); a check-in made by mistake is brick 8's reversal instead.
- **Departure passed** (still in house after the date, until brick 13): check-out posts every night to the booked departure; staying longer is brick 6's extend first.
- **Reverse check-out** (`stay.check_out_reverse`: GM, owner / group admin), same business date, reason required, never your own: the stay back to `checked_in`, folios back to `open`, the room's status left as it is (the GM sets it). Room-night postings stay (they're true). An exception.

**Walk-in (brick 8, changed)**
- The walk-in page gains card **4 Payment** (design #6): method and amount (default the stay total incl. taxes), reference as above, in the same transaction as the walk-in (the shift lock joins its lock order). The button reads **Check in to 302 · take ₦295,800.00** (or "· take $191.11" style for foreign cash).
- **Pay later** (superseded by brick 13b, [stage-1-stay-covered.md](stage-1-stay-covered.md): Pay later now needs a GM or finance's approval or `stay.pay_later`, and the exception is Pay later, not walk-in not paid) (a link under the card) with a required reason (pills "Company will pay", "Guest paying by transfer shortly", "Other"): the walk-in checks in with no payment; the In house row shows **Not paid**; an exception at a live hotel (walk-ins are where an unrecorded payment is easiest).
- Without an open shift: the Payment card says "Open a shift to take payments." and only Pay later is possible.

**Cashier shifts (brick 9, the seam)**
- `shiftPayments` in `apps/api/src/cash/shifts/expected.ts` reads the shift's payment rows: cash NGN in (applied) and out (cash refunds, change given on foreign cash), foreign cash in per currency, POS per terminal, bank transfers in per currency. Transfer refunds have no shift. Reversed payments (voided while the shift is open) cancel their original.
- A POS payment belongs to the taker's shift, whatever drawer its terminal sits at; the shift's count lines add any terminal its payments used (brick 9's rule).

### Organization isolation
- `folios`, `folio_postings`, `posting_tax_lines`, `payments` carry `organizationId`; every read and write filters by the organization from the auth context. A folio, posting, payment, shift, terminal or approval id from another group answers "not found". Reference uniqueness and idempotency keys are per organization.

### Property scoping
- Folios, postings and payments belong to a hotel (composite foreign keys `propertyId` + id to stays, shifts, terminals, bank accounts). A payment's shift, terminal and the folio must be the same hotel (`WRONG_HOTEL`). Every procedure takes the hotel and checks access (`PROPERTY_NOT_FOUND`; archived: read-only "This hotel was archived."). A PIN session acts only on its device's hotel.
- Folio and Deposits held are **hotel pages**; with All hotels, "Folios are per hotel. Pick a hotel." / "Deposits are held per hotel. Pick a hotel." Links carry `?hotel=`. The hotel switch closes an open dialog through the leave guard ("Discard this payment? Nothing was taken.") and cancels a pending approval ("Your request to Tunde is cancelled.").

### Permissions, limits and approvals
| Action | Permission (matrix row) | Limit | Over it / without it |
|---|---|---|---|
| Read a folio, Departures balances | `RESERVATION_READERS` or `payment.take` | – | – |
| Post a charge; move postings between a stay's folios; add Folio B; print a folio | `folio.post` (new): front desk, cashier, GM, finance, owner / group admin | – | "Only front desk, cashiers and managers can post to a folio. Ask your GM." |
| Take a payment or deposit | `payment.take` (new): the `cashier_shift.operate` roles, with your own open shift here | – | "Open a shift to take payments." |
| Void a posting, same business date | `folio.void` (existing row): front desk own postings; GM, finance, owner any | – | kind `posting_void` |
| Correct a posting from an earlier business date | `folio.correct` (existing row): finance, owner / group admin | – | kind `posting_void` |
| Refund | `payment.refund` (existing row, limits ⚑): front desk ≤ ₦20,000, cashier ≤ ₦20,000, GM ≤ ₦100,000, finance any, owner any | per business date (today's refunds by the person at the hotel + this one), NGN | kind `refund` |
| Confirm a transfer was received | `payment.confirm_transfer` (new): GM, finance, owner / group admin; never one you took | – | kind `transfer_confirmation` |
| Check out a guest | `stay.check_out` (new): front desk, GM, owner / group admin | – | "Only front desk, GMs and the owner can check guests out. Ask your GM." |
| Reverse a check-out (same business date) | `stay.check_out_reverse` (new): GM, owner / group admin; never your own | – | "Only a GM or the owner can reverse a check-out." |
| Forfeit a deposit | `deposit.forfeit` (new): GM, finance, owner / group admin | – | "Only a GM, finance or the owner can forfeit a deposit." |
| Use a market FX rate on a payment | `payment.take` + reason | – | – |
| Enter a market FX rate | `finance.setup` + reason | – | – |
| Waive a posted penalty | `penalty.waive` (brick 6) | – | kind `penalty_waiver` |
- **Approval kinds (decision 0027, `apps/api/src/approvals/kinds/`):** `refund` (value: amount in NGN; binding: folio, original payment, amount, method, reason), `posting_void` (binding: the posting id and its amount, reason; approver needs `folio.void` for same-day or `folio.correct` for earlier postings), `transfer_confirmation` (binding: the payment id and amount; approver needs `payment.confirm_transfer`, isn't the taker). Same rules: same hotel, approver works there, has a PIN, never the requester, re-checked when given and used, expire after 30 minutes or at the business date.
- Taking payments, posting, voiding, refunds, asking and approving work in a PIN session. Forfeit and entering a market rate need a personal sign-in (finance setup rule).
- Behind the `front_desk` switch.

### Audit events
All with `recordAudit` in the action's transaction: actor, device, property, business date, before/after, reason, approver (`approverMemberId`). Guest names only; bank account numbers masked (last 4); no card data exists to log.
- `folio.created` (stay, letter, payer), `folio.payer_changed`, `folio.room_nights_to_changed`, `folio.printed`.
- `posting.charged` (folio, charge code, qty, unit gross, gross, net, tax lines, rounding, reference, source `desk` / `room_night` / `penalty` / `forfeit` / `walk_in`, `serviceDate`, `stayNightId`).
- `posting.reversed` (original, kind `undo` / `void` / `correction` / `move`, reason, approver; `exception: 'void'` for voids and `'correction'` for corrections, with `liveProperty`; none for undo and move).
- `posting.moved` (from folio, to folio, postings, reason).
- `payment.taken` (method, currency, foreign amount, FX rate, source and date, NGN applied, change, terminal, masked reference, shift, deposit flag, `fxSource: 'market'` → `exception: 'market_fx_rate'`).
- `payment.voided` (as a reversal, with `exception: 'void'`).
- `payment.transfer_confirmed` (payment, confirmer, how: direct / here / inbox).
- `payment.refunded` (folio, original payment, amount, method, masked account, reference, reason, approver; `exception: 'refund'`, `earlyCheckOut` when it follows one).
- `deposit.forfeited` (reservation, amount, reason).
- `penalty.charged` (penalty, posting) and brick 6's `reservation.penalty_waived` now naming the reversal.
- `stay.checked_out` (stay, room, nights posted, folios and their totals, `early`, `durationSeconds`), `stay.check_out_reversed` (`exception: 'check_out_reversed'`), `room.status_changed` with `source: 'check_out'`.
- `reservation.created` (walk-in) gains `paid: false` and `exception: 'walk_in_unpaid'` with the reason when Pay later is used.
- Approval events (brick 5) with the three new kinds.

### Leakage exceptions
At a live hotel (`liveProperty: true`), on the business date of the action; owner's daily report lines (brick 16):
- **Void** (existing type, now defined): "Void · Room 2xx · ₦6,500.00 Minibar · Chiamaka Eze · Reason: posted to wrong room" (with "Approved by Tunde Bello" when asked). Undo within 8 seconds and moves aren't voids.
- **Correction** (new): "Correction · Room 501 · ₦180,000.00 room night 23 Nov · Kunle Ade · Reason: …".
- **Refund** (existing type, now defined): "Refund · VI-2611-0419 · ₦45,000.00 by transfer · Tunde Bello · Reason: double payment · Approved by Kunle Ade". Early check-out with refund is this line with "after early check-out".
- **Market FX rate used** (new): "Market rate · Room 405 · $10.00 at ₦1,655/$ (CBN ₦1,620) · Chiamaka Eze · Reason: …".
- **Walk-in not paid** (new): "Walk-in not paid · Room 302 · ₦295,800.00 · Chiamaka Eze · Reason: guest paying by transfer shortly".
- **Check-out reversed** (new): "Check-out reversed · Room 405 · Kwame Asante · checked out 07:40 by Chiamaka Eze, reversed 08:05 by Tunde Bello · Reason: wrong guest".
- Facts, not exceptions: charges, payments, moves, forfeits, transfer confirmations (audited; forfeits and confirmations named in the audit log). **Unmatched payment** (existing type) is defined by brick 11.

### Offline behaviour
- **Readable offline:** the folios of the device's hotel's in-house guests and today's arrivals, as last loaded ("Balances as of 17:32"), under the banner "Offline since 17:32. Payments save on this computer and sync later. Balances are as of 17:32." Folio data carries no ID numbers, contact details or full references (masked).
- **Works offline (decision 0009's allow-list): Take payment and Take deposit** by cash (naira or foreign, with the cached FX rate and its date), POS terminal (RRN) and bank transfer (reference; it stays Not confirmed), on a cached folio, on the person's open shift (cached). Applied on the device at once with "Will sync"; queued `payments.take` in the outbox with the idempotency key, client-made ids, shift id, device time and the device's business date.
- **Sync:** the server re-checks everything under its locks, with its own FX rate for the business date it posts on (the cached rate is shown as "at ₦1,620/$ (rate as of 17:32)"; when the server's differs, the NGN applied follows the server and the payment says so). Outcomes: applied; duplicate (first result); **needs attention**, never dropped: reference already used ("Reference … was already recorded on VI-…. Check the receipt."), shift no longer open ("Shift 1 was counted before this payment synced. Ask your GM to record it."), folio settled meanwhile, business date moved on (posted on the current date and flagged for the auditor, as the `offline-sync` skill says).
- **Submit count is blocked** while this device's outbox holds payments for the shift: "3 payments are waiting to sync. Submit your count once they have."
- **Blocked offline** (disabled with the reason, nothing queued): post charge, void, move, refund, confirm transfer, forfeit, check-out and reverse ("Check-out needs a connection to settle the final balance."), walk-in (brick 8), Deposits held actions, print folio ("Print available when you're back online.").

### Business date
- Every posting and payment carries the hotel's **business date** when it was written; room nights also carry `serviceDate` (the night), penalties the penalty's date. Reports read the business date.
- Voids are same-business-date reversals; a posting from an earlier business date is a correction (finance). Night audit (brick 13) closes the date and settles the folios of the day's check-outs to `closed`.
- FX: the latest rate dated on or before the business date. Approvals expire with the business date.

### Tax lines
- Every charge stores its tax lines at posting (tax, rate version, rate, base, amount) and its net and rounding, from `quoteTaxLines(property, businessDate, category, gross, 'inclusive')` for desk charges, penalties and forfeits, and from the stay's stored basis (inclusive or exclusive, decision 0032) with the rules in force on each night for room nights. Never recomputed; a reversal copies them negated; a move copies them.
- Lines appear as service charge, VAT, then state taxes; the rounding line only inside the expanded breakdown. Folio footer: totals per tax. Exempt charges have no lines.
- No taxes set up: posting refused, `TAXES_NOT_SET_UP` ("Kora Abuja's taxes aren't set up yet. Ask finance to set them up."). Payments, refunds and moves don't need taxes.

### Foreign currency
- Folios, charges and tax lines are always naira (owner, Nov 2026; brick 3 Decision 2) ⚑ (Open question 2). Foreign currency is **tender only**: cash in USD, GBP or EUR where the hotel takes it, and transfers into a company's USD, GBP or EUR account; stored with the foreign amount, FX rate (4 decimals), source (`cbn` or `market`), rate date, and the NGN applied (rounded half-up once with `toAmount`). Change in naira. Refunds in naira.
- Display: "$10.00 · ≈ ₦16,200.00 at ₦1,620/$, CBN, 25 Nov 2026"; the folio shows the NGN applied as the payment amount with the foreign line muted beneath.

### Availability locking
- Only **early check-out** changes sellable rooms: brick 6's change service with its locks (1 → 2 → 2b → 3 → 4).
- **Money locks (new, in `docs/ARCHITECTURE.md` and `reservations/locks.ts`):** 2 (hotel FOR SHARE) → 2b (reservation FOR UPDATE: one money change per booking at a time) → **2c** (the taker's cashier shift FOR SHARE; brick 9's submit and close take hotel FOR SHARE then the shift FOR UPDATE, so a payment and a count never interleave) → **2d** (folio rows FOR UPDATE in id order) → 3 (room, at check-out for its status) → 4 (inventory, early check-out only) → 5 (approval rows) → 5b (penalty row, when posting or waiving). Post charge and move: 2 → 2b → 2d. Check-out: 1 (only when early) → 2 → 2b → 2c (if paying inline) → 2d → 3 → 4 → 5. Race tests: two payments on one folio; a payment against a count submit (one waits, never both); check-out against a charge (the charge either lands before and blocks check-out, or is refused "Folio A was settled at 07:40").

### Empty, error and edge cases
- **Empty folio:** "No charges yet. Room nights post at check-out; extras post here as they happen." → **Post charge**. **No Folio B:** **Add folio B** ("For a second payer, e.g. the guest's company").
- **Deposits held empty:** "No deposits held. No guest money is waiting for a stay to start." (no button; the design's "See matched today" is brick 11). Filtered: "No deposits match these filters." → **Clear filters**.
- **Loading:** skeletons of the folio header and rows; **error:** "Couldn't load the folio. Nothing changed; payments already taken are saved." → **Try again**.
- **Amount errors:** "Enter an amount above ₦0.00." · "You can refund up to the ₦33,750.00 credit." · "Enter the 12-digit RRN from the slip." · "Enter the transfer's session reference." · "Pick a terminal."
- **Folio settled meanwhile:** "Folio A was settled at 07:40. Nothing was posted." (`FOLIO_SETTLED`). **Posting already reversed:** "This charge was already voided by Tunde Bello at 09:41." (`ALREADY_REVERSED`).
- **Balance not zero at check-out:** "Folio B still has ₦12,000.00 to pay." (`BALANCE_NOT_ZERO`); credit: "Folio A has ₦5,000.00 credit. Refund it or move it to Folio B."
- **No FX rate / stale:** as above (`FX_RATE_MISSING`). **Terminal archived meanwhile:** "Moniepoint · Calabash was archived. Pick another terminal."
- **Shift counted while the dialog was open:** "Your shift 1 was counted at 14:46. Open a new shift to take payments." (`SHIFT_NOT_OPEN`).
- **Self-approval / self-confirm / self-reverse:** "You can't approve your own refund. Ask another manager." · "You took this transfer. Ask another manager to confirm it." · "You checked Kwame Asante out. Ask another manager to reverse it."
- **Large amounts:** ₦999,999,999,999.99 fits; columns stay aligned. **Many postings:** the list is server-paginated (100 a page) with totals computed on the server over all postings.
- **Archived plan, room or hotel:** postings stay; archived hotel read-only.
- **Idempotency key reused with different details:** "This was already saved." with the result (`IDEMPOTENCY_CONFLICT`).
- **Data import (brick 17):** deposits held at go-live come in as payments on the booking's Folio A with method and reference from the old system and `source: 'import'` on an import shift (one per hotel, opened and closed by the import, marked as such, not counted); in-house guests' balances come in as one opening posting per folio ("Balance brought forward from {old PMS}", category exempt, its own charge code) so no tax is charged twice.

## Behind the scenes
- **Folio postings:** charges, payments, refunds and reversals as above; append-only with the trigger.
- **Night audit (brick 13):** posts each stay night through `postRoomNight` (the same function and unique key); pre-checks "Departures not checked out" and "Open folios of checked-out stays" (none possible here); closes settled folios; expires the new approval kinds.
- **Ledger (Stage 5):** each posting carries department, charge code, tax lines and the entity; each payment its method, terminal, bank account and shift: enough to build the ledger later.
- **Jobs:** none new (brick 5's `approvals.expire` covers the kinds). The one-time penalty backfill runs in the deploy's migration step.
- **Notifications:** in app only (approvals bell). Receipts by WhatsApp or email wait for a provider (`docs/DOMAIN.md` open question).

### Data model sketch
All with `id` (UUID v7), `organizationId`, `createdAt`, `updatedAt`; money `numeric(14,2)` with a currency column; FX `numeric(14,4)`. `folio_postings`, `posting_tax_lines` and `payments` carry `vento_forbid_update_delete()`; `folios` only changes `status` and `payerName` (audited).

| Table | Columns (beyond the above) | Keys and checks |
|---|---|---|
| `folios` | `propertyId`, `reservationId`, `stayId`, `letter` (`A`, `B`), `payerName`, `status` (`open`, `settled`, `closed`), `settledAt`, `settledBusinessDate` | unique (`stayId`, `letter`); composite FKs to the stay |
| `stays` (existing) | + `roomNightsFolio` (`A`/`B`, default `A`), `checkedOutAt`, `checkedOutBy…`, `checkedOutBusinessDate`, `checkOutIdempotencyKey` | check: `checked_out` ⇒ fields set |
| `folio_postings` | `propertyId`, `folioId`, `kind` (`charge`, `payment`, `refund`, `reversal`), `chargeCode`, `department`, `taxCategory`, `description`, `qty`, `unitGross`, `gross` (signed NGN), `net`, `rounding`, `currency` (`NGN`), `businessDate`, `serviceDate`, `stayNightId`, `penaltyId`, `paymentId`, `reversesId`, `reversalKind`, `movedFromId`, `reason`, `reference`, `source`, `byMemberId`, `byName`, `deviceId`, `approvalId`, `idempotencyKey` | unique (`reversesId`); unique (`organizationId`, `idempotencyKey`); room-night uniqueness through `room_night_charges` (below) |
| `room_night_charges` | `stayNightId`, `generation` (1, 2…), `postingId`, `reversalPostingId` | unique (`stayNightId`) where `reversalPostingId` is null; insert-only, except that a correction sets `reversalPostingId` once (a trigger refuses any other update and every delete) |
| `posting_tax_lines` | `postingId`, `taxId`, `taxRateId`, `kind`, `name`, `rate`, `base`, `amount` | FK to posting |
| `payments` | `propertyId`, `folioId`, `shiftId` (nullable only for transfer refunds), `direction` (`in`, `out`), `method` (`cash`, `bank_transfer`, `pos_terminal`), `currency`, `amount` (in `currency`), `fxRate`, `fxSource`, `fxRateDate`, `amountNgn`, `changeNgn`, `posTerminalId`, `bankAccountId`, `reference`, `senderName`, `guestAccountLast4`, `guestAccountName`, `guestBank`, `originalPaymentId`, `reversesId`, `byMemberId`, `byName`, `deviceId`, `businessDate`, `idempotencyKey` | check `shift_id is not null or (method = 'bank_transfer' and direction = 'out')`; unique (`organizationId`, `method`, `posTerminalId`, `reference`) where `direction = 'in'` and not a reversal; FK (`propertyId`, `shiftId`) |
| `payment_confirmations` | `paymentId`, `confirmedByMemberId`, `confirmedByName`, `approvalId`, `how`, `businessDate` | unique (`paymentId`); append-only (brick 11 adds matches beside it) |
| `penalties` (brick 6) | `status` `to_charge → charged` now set with `postingId` | |
| `fx_rates` (brick 3) | `source` `market` now writable (finance, reason) | |

Why a side table: postings are append-only, so "this night's charge was reversed" can't be a flag on the posting. `room_night_charges` holds one row per charge of a night; the partial unique index allows exactly one unreversed charge per stay night, so check-out and night audit (brick 13) can't both charge it, and a corrected night can be charged again as generation 2.

### API procedures (oRPC, contracts in `@vento/shared`)
| Procedure | Input → output | Permission |
|---|---|---|
| `folios.get` | stay (or reservation), page → folios with balance, due at check-out, postings `{ items, page, pageSize, total }` with tax lines, payments with confirmation state, allowed actions | `RESERVATION_READERS` or `payment.take` |
| `folios.addB` / `.setPayer` / `.setRoomNightsFolio` | stay, payer name / letter | `folio.post` |
| `postings.quote` | hotel, charge code, qty, unit gross → net, lines, rounding, gross | `folio.post` |
| `postings.charge` | idempotency key, id, folio, charge code, qty, unit gross, description?, reference? → posting | `folio.post` |
| `postings.undo` / `.void` | idempotency key, posting, reason?, approvalId? → reversal | own (undo, 8 s + grace) / `folio.void` or `folio.correct` |
| `postings.move` | idempotency key, postings, target folio, reason → postings | `folio.post` |
| `payments.take` | idempotency key, ids, folio (or reservation for a deposit), lines (method, amount, currency, terminal, reference, tendered?, fxSource, reason?), `occurredAt`, device business date → payments, folio balance | `payment.take` + own open shift |
| `payments.void` | idempotency key, payment, reason → reversal | taker while shift open, or `folio.void` |
| `payments.confirmTransfer` | idempotency key, payment, approvalId? → confirmation | `payment.confirm_transfer` |
| `payments.refund` | idempotency key, folio, original payment, amount, method, guest account?, reference?, reason, approvalId? → refund | `payment.refund` within limit or approval |
| `deposits.list` | hotel, segment, page → `{ items, page, pageSize, total }` + stat totals | `leakage.view`, `payment.take` or `RESERVATION_READERS` |
| `deposits.forfeit` | idempotency key, reservation, reason → posting | `deposit.forfeit` |
| `checkOut.prepare` | stay, version → nights to post with amounts, folio balances after, blockers (balance, unconfirmed transfers), early-departure quote | `stay.check_out` |
| `checkOut.checkOut` | idempotency key, stay, version, early? (with brick 6's penalty choice) → stay, folios | `stay.check_out` |
| `checkOut.reverse` | idempotency key, stay, reason → stay | `stay.check_out_reverse` |
| `fxRates.enterMarket` | currency, date, rate, reason → rate | `finance.setup` |
| Changed: `walkIn.checkIn` (payment lines or pay-later reason), `reservations.cancel` / `.noShow` (penalty posted), `reservations.waivePenalty` (reversal), `frontDesk.list` (balances, checked out today), `cash.submitCount` (expected from payments) | | as before |

Error codes: `NO_OPEN_SHIFT`, `SHIFT_NOT_OPEN`, `NOT_YOUR_SHIFT`, `FOLIO_SETTLED`, `FOLIO_NOT_FOUND`, `FOLIO_LIMIT` (a third folio), `ALREADY_REVERSED`, `NOT_SAME_DAY` (void → correction), `NOT_YOUR_POSTING`, `CANT_VOID_ROOM_NIGHT`, `REFERENCE_USED`, `REFERENCE_INVALID`, `TERMINAL_ARCHIVED`, `METHOD_OFF`, `FX_RATE_MISSING`, `MARKET_REASON_REQUIRED`, `REFUND_OVER_CREDIT`, `REFUND_OVER_LIMIT`, `SELF_CONFIRM`, `TRANSFER_NOT_CONFIRMED`, `BALANCE_NOT_ZERO`, `NOT_DUE_OUT` (not checked in), `REVERSE_NOT_SAME_DAY`, `SELF_REVERSE`, `TAXES_NOT_SET_UP`, `MOVE_OTHER_STAY`, `PAY_LATER_REASON_REQUIRED`, `OUTBOX_NOT_EMPTY` (count submit), `IDEMPOTENCY_CONFLICT`, brick 5's approval codes, brick 6's `RESERVATION_CHANGED`, `PROPERTY_NOT_FOUND`, `PROPERTY_ARCHIVED`, `FEATURE_OFF`.

### File-level change outline (for one builder)
- **Migration** `0025_folios_payments.sql` (after `0024_rate_plans_inclusive_default.sql`; renumber if another lands first): the tables above, the append-only triggers, the reference and room-night uniques, `stays` columns, `penalties.postingId`; data step posting `to_charge` penalties.
- **Shared** `packages/shared/src/`: `folios.ts` (zod contracts for every procedure above, `DESK_CHARGES` with department and category, `folioBalance(postings)` and `dueAtCheckOut` pure on the decimal helpers, reference validators), `permissions.ts` (rows below), `printing/folio.ts` (`FolioPrintData`).
- **API** `apps/api/src/folios/`: `post.ts` (charge, undo, void/correct), `move.ts`, `room-nights.ts` (`postRoomNight`, `unpostedNights`; the brick 13 seam), `read.ts`, `print.ts`; `apps/api/src/payments/`: `take.ts`, `void.ts`, `refund.ts`, `confirm.ts`, `fx.ts` (server FX lookup, change in naira); `apps/api/src/deposits/` (`list.ts`, `forfeit.ts`, `penalties.ts` posting brick 6's penalties); `apps/api/src/reservations/check-out/` (`prepare.ts`, `check-out.ts`, `reverse.ts`, using `change/` for early departure); `approvals/kinds/refund.ts`, `posting-void.ts`, `transfer-confirmation.ts`; `cash/shifts/expected.ts` (`shiftPayments` query); `reservations/locks.ts` comment (2c, 2d); changes in `front-desk/walk-in.ts`, `front-desk/list.ts`, `reservations/change/` (cancel, no-show, waive), `finance/fx-rates.ts` (market); `seed/folios.ts` after `seed/cash.ts`, adjusting `seed/cash.ts` counts.
- **Web** `apps/web/src/`: route `routes/_app/folio.$stayId.tsx` (hotel page); `components/folio/` (`FolioPage`, `PostingsTable`, `PostChargeDialog`, `TakePaymentDialog` shared with the walk-in Payment card and the check-out sheet, `RefundDialog`, `MoveDialog`, `VoidDialog`, `AuditTrailSheet`, `FolioPrint`); `components/front-desk/CheckOutSheet`; Departures and In house columns; Reservation detail Deposit card; `routes/_app/cash/deposits.tsx`; outbox command `payments.take`; Settings › FX rates market entry; ⌘K "Folio" and "Check out" come with the command palette brick.
- **Tests** next to each file; `apps/web/e2e/folio.spec.ts`, `check-out.spec.ts`; lines in `accessibility.spec.ts`.

### Demo seed
Through the services on their own business dates (D = 25 Nov 2026), after brick 9's cash seed. Brick 9's counted figures for 24 Nov rise by the takings below, so every difference it seeded (₦2,500.00 short, ₦2,500.00 over at hand-over, ₦12,500.00 over) stays the same.
- **Mr Kwame Asante** (405, 22–25 Nov, due out): Folio A. On D−1 Tunde (shift 2, Desk 1) took **₦450,000.00 by transfer** for the stay (ref invented), **Not confirmed**. Charges: Laundry ₦8,000.00 (D−1, Chiamaka), Minibar ₦6,500.00 (D, Chiamaka). Room nights not posted. So the owner can try: check out with the transfer gate (Tunde confirms), pay ₦14,500.00 by POS or $10.00 with ₦1,700.00 change.
- **Mrs Claire Dubois** (24–26 Nov): **Folio A · Guest** and **Folio B · Lumière SARL** (room nights to B). On D: Laundry ₦8,000.00 on A, then **moved to B** by Chiamaka (reason "Company pays"); Minibar ₦6,500.00 posted to A at 09:30 and **voided** at 09:40 by Chiamaka ("Posted to wrong room": the void exception); ₦300,000.00 transfer on B (Chiamaka's open shift 1), Not confirmed.
- **Mr Emeka Kalu** (23–27 Nov, 501): Folio A with a **₦50,000.00 cash deposit for extras** (D−1, Chiamaka's shift 1 of 24 Nov) and Food and drinks ₦12,000.00 (D−1): credit ₦38,000.00.
- **Mrs Ngozi Okafor** (arriving D, 404): **deposit ₦150,000.00 by transfer** on D−1 (Tunde's shift 2), Not confirmed; on Deposits held until she checks in.
- **Mr Kola Shittu** (new booking for 26–28 Nov, Best available): **₦183,750.00 deposit by POS** (Moniepoint · Desk 1, D−1, Chiamaka's shift 1), cancelled on D at 08:10 after the deadline by Chiamaka: first-night penalty ₦150,000.00 posted; **₦33,750.00 credit · Needs a decision**.
- **A refund** on D−1: Tunde refunded ₦5,000.00 cash overpaid by a checked-out guest (written as checked out by the seed), on his shift 2 (the refund exception).
- Brick 6's seeded penalties are posted (charged) on their folios.
- Kora Ikeja GRA, Abuja, Port Harcourt: no folios (empty states).
- **Seed test asserts:** every folio's balance equals the sum of its postings; tax lines plus net equal each gross; no payment without a shift except transfer refunds; references unique; no room night posted; brick 9's three differences unchanged; the void and refund events carry their exceptions; Shittu's credit ₦33,750.00 on Deposits held.

### Owner's review (what to try)
1. As Chiamaka on FD-VI-01 (PIN 2948): **Front desk › Departures**: Mr Asante "Balance ₦14,500.00". **Check out**: room nights to post, the transfer "Not confirmed", **Ask to confirm** → as Tunde (5072) on the same screen, confirm; take $10.00 cash (see ₦1,700.00 change) or ₦14,500.00 by POS with an RRN; **Check out Room 405**; 405 turns dirty.
2. Try the same RRN again on Mrs Dubois' folio: refused with the booking it was used on.
3. Mrs Dubois' folio: Folio A and B, the struck-through minibar with its reason, the moved laundry; **Post charge** Laundry ₦8,000.00 (see VAT only), Undo it; void it after 8 seconds.
4. Mr Kalu: ₦38,000.00 credit; refund ₦25,000.00 as Chiamaka: over her ₦20,000.00 limit → Tunde approves from his inbox (`tunde@kora.example`).
5. As Tunde: **Cash › Deposits held**: Mrs Okafor's deposit, Mr Shittu's ₦33,750.00 "Needs a decision"; refund or forfeit it. Then reverse Mr Asante's check-out with a reason.
6. Walk-in (W) with the Payment card; then one with **Pay later** and a reason.
7. Close Chiamaka's shift (Cash): the expected totals now include the payments she took (seen only after Submit count).
8. Turn off the network on a folio: Take payment works ("Will sync"), Post charge and Check out are disabled with their reasons; back online, it syncs.
9. Phone (375px): folio, Take payment bottom sheet, check-out sheet.
10. As `adaeze@kora.example` with **All hotels**: "Folios are per hotel. Pick a hotel."

## Reports
No new reports. From the fixed catalogue:
- **Deposits held** (brick 15): the PDF and period view of this page's data.
- **Cashier / shift report** (brick 15): takings by method from `payments.shiftId`.
- **Revenue by department & payment method** and the **manager's flash** "cash collected" (brick 15): postings by department and business date; payments by method.
- **Tax report** (brick 15 / Stage 5): stored tax lines per business date.
- **No-shows & cancellations** (brick 15): penalties charged, waived (now with postings) and forfeits.
- **Owner's daily report** (brick 16): the exception lines above.
- **Arrivals / departures / in-house** (brick 15): balances and checked out.

## UI copy
- Folio page: "Kwame Asante" · "Room 405 · Deluxe King · 22–25 Nov 2026 · 3 nights · VI-2611-…" · badge "Due out today" · tabs "Folio A · Guest" "Folio B · Lumière SARL" · "Add folio B" · "Balance ₦14,500.00" / "Settled" / "Credit ₦38,000.00" · "Plus 3 room nights to post at check-out ₦450,000.00 · Due at check-out ₦464,500.00" · "Room nights to Folio A" · buttons "Post charge" (P) "Take payment" (T) "Move charges" "Audit trail" "Print folio" "Check out" (O) · columns "Business date" "Description" "Department" "By" "Amount" · "Includes" · "Rounding" · pill "Show voids 1" · "Payment · POS terminal · Moniepoint · Desk 1 · RRN 412038877195 · Chiamaka Eze · shift 1" · "Not confirmed" · "Confirmed by Tunde Bello · 07:42" · "Moved to Folio B" / "Moved from Folio A" · "Void · Posted to wrong room · Chiamaka Eze · 09:40"
- Post charge: "Post charge · Folio A" · "Kwame Asante · 405 · business date 25 Nov 2026" · "Charge" · "Qty" · "Price incl. taxes" · "Description" · "Reference" · "Posts to Folio A" · "Post ₦8,000.00" (↵) · "Saved to the audit trail with your name and device."
- Take payment: "Take payment · Folio A" · "balance ₦14,500.00" · "Cash ₦" "Cash US$" "Cash £" "Cash €" "Bank transfer" "POS terminal" · "Amount" · "Tendered" · "Change to give ₦1,700.00" · "≈ ₦16,200.00 at ₦1,620/$, CBN, 25 Nov 2026" · "CBN official ₦1,620.00" / "Market ₦1,655.00 · reason needed" · "Session reference" (hint "From the guest's transfer receipt or the bank alert") · "Sender name" · "Paid into Zenith Bank ••••4471" · "Terminal" · "RRN" (hint "12 digits, on the slip") · "Add method" (⇧A) · "Paying" · "Balance after" · "Take ₦14,500.00 by POS" / "Take $10.00 · give ₦1,700.00 change" / "Take $40.00 + ₦27,687.50"
- Deposit card: "Deposit" · "Deposit due ₦150,000.00 by 23 Nov · ₦0.00 received" · "Take deposit" · "Deposit received ₦150,000.00 · transfer · not confirmed in the bank yet"
- Confirm transfer: "Confirm ₦450,000.00 reached Zenith Bank ••••4471?" · "From Kwame Asante · ref 100004…1234 · 24 Nov · taken by Tunde Bello. Check your bank app or statement first." → "Confirm transfer received" · "Ask to confirm" · prompt "Confirm a ₦450,000.00 transfer for Kwame Asante? Requested by Chiamaka" → "Confirm transfer received"
- Void: "Void ₦6,500.00 Minibar on Room 2xx?" · "It stays on the folio struck through, with the reversal, your name and reason." · "Reason (required)" pills "Posted to wrong room" "Posted to wrong folio" "Duplicate" "Guest disputes charge" "Other" → "Void charge" / "Void payment" · "Posted on 24 Nov 2026, before last night's audit. This is a correction." → "Correct charge" · "Ask for approval"
- Move: "Move to Folio B · Lumière SARL" · reasons "Company pays" "Guest request" "Posted to wrong folio" → "Move 1 charge"
- Refund: "Refund · VI-2611-0419" · "Credit ₦45,000.00" · "Amount" · "Method": "Cash from your drawer" / "Bank transfer to guest" · "Guest's bank" "Account ending" "Account name" "Transfer reference" · "Original payment" · reasons "Double payment" "Overcharge" "Cancellation" "Unused deposit" "Early check-out" "Other" · "Refund ₦45,000.00" · "₦45,000.00 is over your ₦20,000.00 refund limit. A manager can approve it here." → "Ask for approval · ₦45,000.00" · approver: "Approve and refund ₦45,000.00"
- Check-out: "Check out · Kwame Asante · Room 405 · 22–25 Nov 2026 · 3 nights" · steps "Room nights" "Settle" "Check out" · "3 nights to post: 22, 23, 24 Nov · ₦450,000.00" · "Leaving early: 26 and 27 Nov will be released." · "₦450,000.00 transfer isn't confirmed in the bank yet. Ask Tunde to confirm it, or take another payment." · "Folio A has ₦5,000.00 credit. Refund it or move it to Folio B." · "Check out Room 405" (↵)
- Reverse check-out: "Reverse check-out for Kwame Asante?" · "He goes back in house in Room 405 and the folios reopen. Recorded with your name. The owner sees this in tomorrow's report." · reasons "Wrong guest" "Guest is staying on" "Other" → "Reverse check-out"
- Deposits held: "Deposits held" · "Kora Victoria Island · money received for stays not yet started · not revenue until applied" · "Held" "0–30 days" "31–90 days" "Over 90 days" · columns "Booking" "Guest" "Arrival" "Held" "Paid by" "Age" · pills "All" "Needs a decision 1" · "Open" · "Refund or forfeit" · forfeit: "Forfeit ₦33,750.00 from Kola Shittu's cancelled booking?" "It's posted as hotel revenue with your name and reason." → "Forfeit ₦33,750.00"
- Walk-in: "4 Payment" · "Check in to 302 · take ₦295,800.00" · "Pay later" · "Reason the guest isn't paying now" · "Not paid"
- Toasts: "₦8,000.00 posted to Room 2xx · Undo" · "Charge undone" · "Charge voided" · "₦14,500.00 taken · POS · Moniepoint · Desk 1" · "$10.00 taken · ₦1,700.00 change" · "₦150,000.00 deposit taken" · "Transfer confirmed" · "₦25,000.00 refunded" · "1 charge moved to Folio B" · "Kwame Asante checked out of 405" · "Check-out reversed" · "₦14,500.00 taken · Will sync"
- Errors: as in "Empty, error and edge cases" · "Open a shift to take payments." → "Open cashier shift" · "Reference 100004…1234 was already recorded on VI-2611-0455 (₦183,750.00, 24 Nov). Check the receipt." · "Shift 1 was counted at 14:46. Refund the guest instead." · "You took this transfer. Ask another manager to confirm it."
- Empty: "No charges yet. Room nights post at check-out; extras post here as they happen." → "Post charge" · "No deposits held. No guest money is waiting for a stay to start." · All hotels: "Folios are per hotel. Pick a hotel." / "Deposits are held per hotel. Pick a hotel."
- Offline: "Offline since 17:32. Payments save on this computer and sync later. Balances are as of 17:32." · "Will sync" · "Posting charges needs a connection." · "Check-out needs a connection to settle the final balance." · "Refunds need a connection." · "3 payments are waiting to sync. Submit your count once they have." · sync: "Shift 1 was counted before this payment synced. Ask your GM to record it."
- Permission denied: "Only front desk, cashiers and managers can post to a folio. Ask your GM." · "Only front desk, GMs and the owner can check guests out. Ask your GM." · "Only a GM, finance or the owner can forfeit a deposit."
- Print: "Guest folio" · "Folio A · Guest" · "Printed 25 Nov 2026 07:41 by Chiamaka Eze · FD-VI-01"

## Out of scope
- **Payment matching**, bank and terminal lines, "Matched", the unmatched payment exception (brick 11).
- **City ledger**, company folios, routing rules, credit limits, settle to company, statements, **invoices** and any e-invoicing (brick 12).
- **Night audit:** automatic nightly room and tax charges, the business date roll, closing folios (brick 13). Until then room nights post at check-out.
- **Online payments** (Paystack, payment links, VCCs) (Stage 4); receipts by WhatsApp or email (provider not chosen); 80mm receipts at the desk.
- Late charges on a settled folio (minibar found after check-out), moving charges to another guest's folio, more than two folios per stay, a charge price list or charge setup screen, foreign-currency folios or refunds, POS terminal refunds, cheques, vouchers, paid-outs from the drawer, mid-shift safe drops.
- Post to room from the restaurant and bar (Stage 3), minibar stock (Stage 2/3), group master folios (brick 14).

## Open questions for the owner
**Decided by the owner on 2026-11-28: the recommended answer to all four.** ⚑ marks where each applies.

1. **Can a guest check in, or check out, on a bank transfer that nobody has confirmed reached the account?** Recommended: **check in yes; check out no, until a GM, finance or the owner confirms the transfer in the bank app (from the approvals inbox or with their PIN at the desk), or the guest pays another way. Brick 11's matching then confirms transfers by itself.** Why: fake transfer alerts and edited receipts are the most common way guests leave Nigerian hotels without paying; at check-in the guest is still in the building and the bill can still be settled, at check-out the room and the money leave together. The confirm is one tap for a manager with the bank app and puts a second name on every transfer that lets a guest go.
2. **Do foreign guests settle in US dollars at the desk, or in naira at a set rate?** Recommended: **folios stay in naira (as you decided in November); dollars, pounds and euros are accepted as cash (and transfers into the company's USD account) at the day's CBN rate, with change in naira; a market rate only when finance has entered one for the day, with a reason on each payment, and it shows in your morning report.** Why: one currency on every bill keeps taxes, reports and the count simple; naming the rate source and date on every dollar payment is what stops a cashier choosing her own rate.
3. **What refund can each role give without asking?** Recommended: **front desk and cashiers up to ₦20,000.00 (unused incidental deposits at check-out), GM up to ₦100,000.00, finance and the owner any amount; above that a manager's PIN or inbox approval; every refund, of any size, is in your morning report.** Why: small cash refunds of a guest's own deposit happen at most check-outs and shouldn't wait for the GM, while larger refunds, usually by transfer after a cancellation, are where money can be sent to the wrong account. The amounts are limits you can change per role in Permissions and limits.
4. **Is a PDF folio or invoice needed now, or is a printed A4 folio from the browser enough?** Recommended: **an A4 "Guest folio" printed from the browser in this brick, with no invoice number; the numbered invoice PDF comes with corporate accounts (brick 12), once the e-invoicing rules from the 2025 tax acts are checked.** Why: guests and companies mostly want the itemised bill on paper or as a photo; calling it an invoice or numbering it creates tax obligations we haven't confirmed, and the PDF service is better built once, for invoices and statements together.

**Legal checks (not owner decisions, finance or legal to confirm before the pilot):** the tax treatment of cancellation and no-show penalties and forfeited deposits (seeded as `accommodation`, taxes backed out of the amount the guest was told: VAT and Lagos consumption tax may or may not apply to a penalty); whether service charge applies to penalties; whether the A4 guest folio needs any statutory wording under the 2025 acts or FIRS/NRS e-invoicing; retention of payment records (tax and accounting duties). All rates remain brick 3's To verify.

## Changes needed in `docs/DOMAIN.md`
1. **Folio** row: "The bill for a stay, per payer: Folio A (guest) and optionally Folio B (another payer, by name) in Stage 1; company folios from brick 12. Status `open → settled` (at check-out, balance ₦0.00) `→ closed` (when night audit closes that business date). Balance = sum of postings, never stored. A deposit opens Folio A before arrival."
2. **Posting** row: add "Kinds `charge`, `payment`, `refund`, `reversal`; charges store net, tax lines and rounding; room nights carry the stay night and post once per night (check-out until brick 13, then night audit). Moves between a stay's folios are a reversal plus a copy."
3. **Void / correction** row: "Void: a reversal on the same business date (front desk own postings; GM, finance, owner any). Correction: a reversal of a posting from an earlier business date (finance, owner). Payments are voided only while their shift is open; afterwards, refund. Both exceptions."
4. New terms (Folios, payments): **Payment** ("Money received or paid back on a folio: method, amount and currency, FX rate, source and date for foreign tender, NGN applied and change, terminal and RRN or transfer reference (unique in the group), the taker's open shift (none only for refunds by transfer), confirmation state."); **Transfer confirmation** ("A GM, finance or the owner confirming a desk-recorded transfer reached the account; never the taker; needed before check-out ⚑; replaced by matching in brick 11."); **Refund** ("Paying back a folio's credit, in cash from the refunder's shift or by transfer, with a reason; limits per role; always an exception."); **Deposits held** ("Credit on folios of stays not yet checked in: upcoming, cancelled or no-show; not revenue until applied; cancelled and no-show credit needs a refund or forfeit."); **Forfeit** ("Keeping a cancelled or no-show booking's credit as revenue, GM, finance or owner, with a reason."); **Desk charge** ("A charge from the fixed list (laundry, minibar, food and drinks, early check-in, late check-out, extra bed, airport transfer, damage, other), price incl. taxes."); **Due at check-out** ("Balance plus room nights not yet posted, until night audit exists.").
5. **Deposit** row: "Money received before arrival, recorded as a payment on the reservation's Folio A; it applies itself at check-in."
6. **Check-out** row: "Room nights not yet posted are posted; every folio settles to ₦0.00 (credit refunded or moved); transfers confirmed ⚑; stay `checked_out`, folios `settled`, room dirty. Early check-out shortens the stay through the change service. A GM can reverse it the same business date (an exception). City ledger settlement from brick 12."
7. **Penalty** row: "`to_charge → charged` (posted as a charge on Folio A in the cancel or no-show transaction, paid from any deposit) or `waived` (a reversal once charged). Tax treatment: To verify."
8. **Permissions matrix:** new rows "Post a charge or move postings between a stay's folios (`folio.post`)" (front_desk ✓, cashier ✓, GM ✓, finance ✓, owner ✓); "Take a payment or deposit (`payment.take`)" (the `cashier_shift.operate` roles, own open shift); "Confirm a transfer was received (`payment.confirm_transfer`)" (GM ✓, finance ✓, owner ✓); "Check out a guest (`stay.check_out`)" (front_desk ✓, GM ✓, owner ✓); "Reverse a check-out (same business date) (`stay.check_out_reverse`)" (GM ✓, owner ✓); "Forfeit a deposit (`deposit.forfeit`)" (GM ✓, finance ✓, owner ✓). Changed: **Refund** front_desk ≤ ₦20,000, cashier ≤ ₦20,000 ⚑ (GM ≤ ₦100,000, finance any, owner any unchanged). Keys for the existing rows: `folio.void`, `folio.correct`, `payment.refund`. Paragraph: "Payments need your own open cashier shift at the hotel and work offline (cash, POS, transfer with reference); refunds, voids, moves, check-out and confirmations need a connection. Nobody confirms a transfer they took, reverses their own check-out or approves their own refund or void."
9. **Approval** row, kinds: add "`refund`, `posting_void`, `transfer_confirmation` (brick 10)".
10. **Exception** list: define **void** (`posting.reversed` kind void, `payment.voided`), **refund** (`payment.refunded`), and add **correction**, **market FX rate used** (`payment.taken` with `fxSource: 'market'`), **walk-in not paid** (`reservation.created` with `exception: 'walk_in_unpaid'`), **check-out reversed** (`stay.check_out_reversed`).
11. **FX rate** row: "`market` rates entered by finance with a reason (brick 10); a payment using one needs a reason and is an exception."
12. **Open questions:** settle "can keys be issued before a transfer is matched" as "a guest can check in but not check out on a transfer not confirmed (⚑ brick 10)"; add "Tax treatment of penalties and forfeited deposits: To verify".

## Changes needed in walkthroughs (product-manager, same change as the build)
- `front-desk-morning.md`:
  - Steps 4–5 (Mr Mensah's check-out, Acme): Stage 1 note: "the POS part is brick 10 (Take payment, RRN, on her shift); Settle to Acme, the invoice and the credit check are brick 12; the receipt to WhatsApp waits for a provider." Audit events become `payment.taken`, `stay.checked_out`.
  - Step 9: "She picks Bank transfer on the walk-in's Payment card, ₦299,900.00*, session reference; the walk-in checks in with the payment on her shift; ₦50,000.00 sits as credit for extras. *Behind the scenes:* `payment.taken` (Not confirmed); no key is recorded (after v1)."
  - Step 11: "takes ₦30,000.00 cash as a deposit for extras on Folio A (on her shift); Folio B and routing to Acme come with brick 12."
  - Step 13 (or the departure step): check-out of Mr Asante with the transfer confirmation, as this spec's flow C.
  - "What can go wrong" adds "Transfer not confirmed at check-out: Tunde confirms it from his phone" and "Same RRN typed twice: refused with the booking it was used on". "Targets" adds "post a charge 3 clicks; take a payment 2; check out a settled guest 2; with a split payment under 90 s". "Becomes tests" adds this spec's API and e2e lists.
- `guest-stay.md`: the deposit paid by transfer lands on the booking's Folio A and shows Not confirmed until a manager confirms it; check-out settles in naira, dollars at the CBN rate with change in naira.
- `night-audit.md` step 3: "From brick 10 the penalty is posted with tax lines in the no-show transaction and paid from the deposit held; any credit left is on Deposits held for a refund or forfeit." Room charges: "until brick 13, room nights post at check-out; the audit then posts each night once (same key)".
- `owner-morning.md`: exception lines for void, refund, correction, market rate, walk-in not paid, check-out reversed.
- `docs/journeys/README.md` demo world: the folios, deposits and payments of the seed above; Mr Kola Shittu's cancelled booking.

## Changes needed in `docs/design/screen-inventory.md`, `docs/design/CHANGES.md`, help, skills and `docs/ARCHITECTURE.md` (with the build)
- **Inventory:** "Folio and check-out" → built (Stage 1 brick 10: Folio A/B, postings with tax breakdown, void, move, take payment, check-out; settle to company with brick 12). "Post charge, take payment, refund, transfer to another folio" → built. "Deposits held" → built (Apply removed; export with brick 15).
- **CHANGES (what the designs show, and what changes):**
  - **Folio (#7)** shows Ibrahim Sule in 611, Folio A Acme (room & breakfast, credit meter, "Settle ₦518,175.00 to Acme Energy Ltd") and Folio B Guest (POS checks, minibar, laundry, a void), prices excl. taxes with "₦46,550.00 incl." beneath, an aside "Settle Folio B" with a USD cash line and a POS line, "After settlement: Receipt to WhatsApp / Invoice PDF / Print 80mm", a void dialog with a "your void limit ₦20,000.00" line, an audit trail sheet. Changes: **Folio A is the guest** and B the second payer by name (company folios with brick 12); amounts are the gross incl. taxes with **Includes** expandable (decision 0032), not net with an incl. figure; the Acme card, credit meter and Settle to company wait for brick 12; "After settlement" becomes **Print folio** (A4) only; the aside becomes the check-out sheet's Settle step; the void dialog has no amount limit (the matrix has none: same-day own postings, otherwise a GM), so "your void limit ₦20,000.00" becomes "Posted before last night's audit · this is a correction" where true; **Check out** becomes enabled when settled; restaurant checks on the folio come with Stage 3; Chidi Eze and Kemi Adeyemi are the seed's Chiamaka and Tunde.
  - **Post charge (#31)** shows Department + Item, "Unit price, excl. taxes", reference and "Post ₦5,512.50". Changes: one **Charge** picker from the fixed list (department follows), **Price incl. taxes**, preview "Includes".
  - **Take payment (#31)** shows USD cash at CBN and a POS line, the CBN / Market segmented choice, "Send receipt to WhatsApp". Changes: change in naira shown for foreign cash; the market choice only when finance entered a market rate; the WhatsApp receipt waits for a provider; "Paystack" isn't offered.
  - **Refund (#31)** shows a double transfer refunded by bank transfer with the approval block. Changes: method adds **Cash from your drawer**; the limit line names the person's limit; "Send to their phone instead" is brick 5's **Send to {name}'s inbox**.
  - **Transfer charges (#31)** "Folio B → Folio A" with Acme's credit line. Changes: called **Move to Folio B**; the credit line and contract note wait for brick 12; payments can be moved too.
  - **Deposits held (#34)** as described; **Apply** removed, **Open** added for upcoming bookings; Export and "See matched today" later.
  - **New (patterns, ui-designer to check):** the check-out sheet steps, the Deposit card on the reservation detail, the walk-in Payment card with Pay later, the transfer confirmation prompt, the Departures balance column, the A4 print layout.
- **Help:** new `docs/help/front-desk/take-a-payment.md`, `post-a-charge.md`, `check-out-a-guest.md`, `deposits-held.md`; update `do-a-walk-in.md`, `when-the-internet-drops.md`.
- **Skills:** `offline-sync` allow-list row "payments and deposits by cash, POS (RRN) and transfer (reference, Not confirmed) on a cached folio, on the taker's cached open shift; count submit waits for the outbox"; `design-system` Folio pattern: "Folio A · Guest / Folio B · {payer}; amounts gross incl. taxes with Includes; payments show the shift and confirmation"; `printing`: the A4 guest folio layout.
- **ARCHITECTURE:** `folios/`, `payments/`, `deposits/`, `reservations/check-out/`; lock positions 2c (shift FOR SHARE) and 2d (folios); room nights once per stay night (decision 0033); the append-only triggers on the new tables.

## Tests (tester, with the build)
**API** (against the test database)
- Posting: tax lines from `quoteTaxLines` stored; inclusive lines + net + rounding = gross (property test with random prices and the seeded rules); exempt has no lines; `TAXES_NOT_SET_UP`; undo within 8 seconds only by the poster; void same day (own for front desk, any for GM), correction for earlier dates (finance only), `posting_void` approval bound to the posting and not usable by the requester; reversed once only; raw-SQL update and delete on postings, tax lines and payments refused by the trigger.
- Payments: no shift → `NO_OPEN_SHIFT`; shift counted → `SHIFT_NOT_OPEN`; payment and count submit race (200 runs: the count's expected either includes the payment or the payment is refused); split of three methods in one transaction (a failure saves none); FX looked up on the server, rounded once, change in naira; market rate needs a reason and writes the exception; references unique per method across the group (race of two folios with one reference: one wins); POS needs an active terminal of the hotel; overpayment leaves credit; void only while the shift is open and lands on that shift; idempotent replay.
- `expectedFor` with real rows: cash in, change out, cash refund out, foreign cash, two terminals (one not at the drawer), transfers; voided payments cancel; transfer refunds ignored.
- Refunds: limit per role (front desk ₦20,000.00 allowed, ₦20,000.01 needs `refund`), approver with a higher limit, never the requester; can't exceed credit; cash from the refunder's shift; transfer refund without a shift (the check constraint allows only that).
- Transfer confirmation: never the taker; check-out refused while a transfer is not confirmed; `transfer_confirmation` approval bound to the payment.
- Room nights: check-out posts each unposted night with that night's tax rules; a second posting for a night refused by the database (race: two check-outs, or check-out against a simulated audit post); a reversed night can be posted again (correction flow).
- Check-out: balance must be ₦0.00 on every folio; room set dirty in the transaction; early check-out releases nights through brick 6 (inventory rows locked; penalty from terms); reverse check-out GM only, same day, never own, exception.
- Deposits: deposit creates Folio A before arrival; check-in shows the credit; cancel and no-show post the penalty and leave the credit on Deposits held; forfeit permission and reason; the deploy backfill posts `to_charge` penalties once (idempotent).
- Walk-in: payment in the walk-in transaction; Pay later needs a reason and writes `walk_in_unpaid`.
- Permissions per row; PIN session only its hotel; organization isolation and property scoping (ids from another group or hotel answer not found); feature switch; audit events in the same transaction (a failed check-out writes none).
- Offline command `payments.take`: replay returns the first result; conflicts (reference used, shift counted, folio settled, business date moved) answered as needs attention.

**Web** (Vitest): `folioBalance` and `dueAtCheckOut`; the payment dialog's change and FX preview; reference validators; the check-out sheet's blockers; count submit disabled while the outbox has payments.

**E2E** (`apps/web/e2e/folio.spec.ts`, `check-out.spec.ts`, desktop and phone): post a charge in 3 clicks and undo; take a POS payment in 2 clicks; split USD cash + POS with change; void with a reason; move to Folio B; refund over the limit with Tunde's PIN on the same screen; check out Mr Asante with the transfer confirmation (timed under 90 s); deposit on a future booking; Deposits held refund; walk-in with payment and with Pay later; offline payment queued and synced, check-out disabled offline; All hotels shows Pick a hotel. `accessibility.spec.ts` gains the folio (A and B, voids shown, audit trail sheet), each dialog (post, payment with foreign cash, refund with approval, move, void), the check-out sheet (with the transfer blocker), Deposits held (with and without rows, offline), the walk-in Payment card, the print layout, light and dark, desktop and phone.
