# Purchase orders and receiving

- **Status:** approved (15 Dec 2026, Stage 5 plan row 10, ⚑ 10). Where the build differs, see "As built" at the end.
- **Stage:** 5 (brick 10 of `stage-5-plan.md`; nothing here depends on brick 5, NRS e-invoicing, which is shelved)
- **Module:** Inventory & Procurement
- **Walkthroughs:** golden thread hop 6, restated without recipes as far as this brick reaches (requisitions and issues are brick 11); new `docs/journeys/receiving.md`: Musa receives Bariga Fresh Fish's tilapia at the gate.
- **Screens:** #14 Purchase order and receiving; #44 Receive at the gate (`Receiving`, `ReceivingBefore`, `ReceivingAfter`). Purchase orders live under the **Stores** module, behind the `inventory` switch.
- **Decisions:** 0040 (Stage 5 choices), 0004 (ledger), 0021 (feature switches), 0027 (approvals).

## Problem
Kora orders fish and diesel by phone. Nobody approves the price before it is ordered, the gate signs for whatever arrives, and the supplier's invoice is paid without anyone checking it against what came in. Short deliveries and padded invoices are invisible.

## Persona and job
- **Storekeeper** (Musa), phone at the back gate, several times a week: raises an order, receives deliveries against it, photographs the delivery note.
- **GM / finance / owner** (Tunde / Kunle / Adaeze): approve orders within their limits, from the approvals inbox.
- **Finance** (Kunle), laptop: enters the supplier's bill against the receipt; sees any bill above what was received.

## Success looks like
- No order over the raiser's limit reaches a supplier without someone else's yes.
- A delivery is received in one pass on a phone, with a photo, and stock and average cost move at once.
- Every bill for ordered goods is checked against what was received at the ordered price; padding shows as an exception.

## User flow
1. Stores › Kora Victoria Island › **Purchase orders** › **New order**: supplier (Bariga Fresh Fish Ltd), store (Kitchen store), expected date, lines (item, quantity in its purchase unit, price per purchase unit); total shown. **Submit** (3 clicks after the lines).
2. Within the raiser's `purchase_order.approve` limit it is approved at once; otherwise it reads "Waiting for approval · Tunde" and Tunde approves it in the inbox (PIN).
3. **Send**: email the PDF to the supplier's email, or **Print** and **Mark as sent**.
4. At the gate (phone): Purchase orders › PO-VI-0001 › **Receive**: each line shows ordered, already received and an empty "Received now" box; **Delivery note photo**; **Receive** (PIN). The order reads Part received or Received; stock and average cost update.
5. Finance › Bills › **New bill › Against a receipt**: pick GRN-VI-0001; lines come filled at the received value; type what the supplier's invoice says; **Save**. Above the received value it reads "₦… above what was received at the ordered price" and goes to a bill approver.

## Acceptance criteria

### Main path
- **Purchase order:** hotel, store (delivered into), supplier (not archived), expected date, note, and lines: item (stocked in that store), quantity in the item's purchase unit `numeric(14,3)` > 0, price per purchase unit (money, `numeric(14,2)`, ≥ 0), line value = quantity × price rounded once half-up to kobo; total = sum of line values. NGN only. Number `PO-{hotel code}-0001`, per hotel, given on submit.
- **Statuses:** `draft → approved → sent → partially_received → received → closed` (DOMAIN), plus `cancelled`. A draft is edited freely by its raiser. **Submit:** if the raiser's own `purchase_order.approve` limit covers the total, it is approved at once; otherwise it goes to approval (kind `purchase_order`, ⚑ 10) to one person at the hotel whose limit covers it (GM before finance before owner), never the raiser; the limit and the order's state are re-checked at the yes (decision 0027); a decline returns it to draft with the comment; it waits 30 days, then expires back to draft.
- **Send:** an approved order is emailed as an A4 PDF to the supplier's email (Email provider), or printed and marked sent; either moves it to `sent` and can be repeated (resend, reprint) without changing it. Receiving is allowed from `approved` too (an order phoned through).
- **Cancel:** an order with nothing received, in draft, waiting, approved or sent, is cancelled with a reason (a waiting approval is withdrawn).
- **Receiving (a goods received note, GRN):** against an `approved`, `sent` or `partially_received` order; needs a connection and the receiver's PIN. Per line: quantity received now (purchase units, ≥ 0; at least one line > 0); a delivery note photo (private bucket, short-lived links, required); optional supplier delivery note number. Numbered `GRN-{hotel code}-0001`. The receiver sees ordered and already-received quantities and the ordered price; the price is not changed at the gate (a price difference is settled on the bill).
- **Over-receiving:** receiving more than a line's ordered quantity less what was already received needs a reason and is the exception `received_over_order` ("PO-VI-0001 · tilapia · 2 kg over order · received by Musa").
- **Order status after a receipt:** `received` when every line is received in full, else `partially_received`. **Close** a part-received order with a reason: what is still to come is not expected any more (`closed`). A received order closes itself when every receipt on it is billed.
- **Value of a receipt line:** received quantity × ordered price, rounded once half-up to kobo. Quantity into stock = received quantity × the item's conversion (issue units, `numeric(14,3)`).
- **Average cost** (per store and item, per issue unit, `numeric(14,4)`), with old quantity Q₀ and old average A₀ before the receipt, received issue units q and received value V:
  - When Q₀ > 0: **A₁ = (Q₀ × A₀ + V) ÷ (Q₀ + q)**, computed with `Decimal` and rounded once half-up to 4 places.
  - When Q₀ = 0 (or the item has never had stock): A₁ = V ÷ q.
  - When Q₀ < 0 (possible only once brick 11 issues exist): A₁ = V ÷ q, and the stock already issued at A₀ is revalued so the store's value equals the ledger: the receipt journal also carries Q₀ × (A₁ − A₀) rounded to kobo between the category's stock and cost accounts (for Q₀ < 0 and A₁ > A₀: Dr cost, Cr stock; the reverse when A₁ < A₀).
  - A line received with value 0 (price 0) still uses these formulas. Average cost changes only on receipts.
- **Movement:** one append-only `receipt` movement per line received, quantity q (issue units), unit cost V ÷ q (4 places) and value V, dated the hotel's business date.
- **Receipt journal** (source `goods_receipt`, one per GRN, dated the business date, posted only when `finance` is on too, as counts): per line **Dr** the item category's stock account (brick 9 mapping) by hotel and the category's department, **Cr goods received not invoiced** (GRNI) for V; plus any revaluation line above. Balanced, append-only.
- **GRNI** is a new chart account `2030 Goods received not invoiced` (liability), a payables control account mapped per company like accounts payable, added to existing companies when the code is free; a manual journal that uses it is refused (`ACCOUNT_CONTROLLED`).
- **Bill against a receipt** (brick 6's bill, `bill.enter`): Bills › New bill › **Against a receipt** lists the supplier's GRNs not yet billed. One bill per GRN. Its lines are the GRN's lines, filled with the received value, which the enterer changes to the supplier's invoice; input VAT as on any bill. When approved it posts: per line **Dr GRNI** the line's received value, and the difference (billed − received value) **Dr** (or **Cr** when billed less) the category's cost account by hotel and department; Dr input VAT; Cr accounts payable. So GRNI for that receipt clears to zero.
- **`bill_over_order`:** when a bill's total before VAT is above its GRN's value at the ordered price, it is the exception `bill_over_order` ("Bariga Fresh Fish · BFF-2211 · ₦12,000.00 above what was received") and needs the bill approver (`bill.approve` covering the total, never the enterer) even when the enterer's own limit would cover it.
- **Diesel:** an item of the fuel store, ordered and received the same way (fuel 1340/6430 accounts).
- **Pages:** Purchase orders per hotel (status filter, server-paginated, newest first); the order page (lines with ordered, received, to come; receipts with their photo and bill); the receive screen (phone first). Items below their reorder level on the store page link to **New order** with the item filled.

### Organization isolation
- Every new table has `organizationId`; another group's ids give "not found".

### Property scoping
- Orders and receipts belong to a hotel; a member sees and acts only on their hotels'. Suppliers stay group-wide.

### Permissions, limits and approvals
- `purchase_order.raise` (storekeeper, F&B manager, GM, finance): draft, submit, send, cancel, close.
- `purchase_order.approve` with an `amount_ngn` limit, seeded GM ≤ ₦500,000, finance ≤ ₦5,000,000, owner and group admin any (configuration per group).
- `stock.receive` (storekeeper, F&B manager, GM): receive; allowed in a PIN session on a shared device.
- Raising, approving, sending and closing need a personal sign-in. Viewing orders needs any of these or `ledger.view`.
- Brick 9's rule holds: quantities on hand and average cost are shown only with `stock.approve_count` or `ledger.view`. Order prices and receipt values are shown to anyone who can see the order (they raise it).

### Audit events
- `purchase_order.created/changed/submitted/approved/declined/sent/cancelled/closed` (closing and cancelling with the reason), `goods.received` (lines, values, over-order reason), and brick 6's `bill.*` events naming the GRN.

### Leakage exceptions
- `received_over_order` and `bill_over_order` on the owner's daily report, as above.

### Offline behaviour
- Needs a connection (the plan says so). The receive screen keeps typed quantities and the photo on the device until submitted.

### Business date
- Receipts, movements and journals use the hotel's business date; orders carry the calendar date raised and the expected date.

### Tax lines
- None on orders or receipts; input VAT is on the bill (brick 6).

### Foreign currency
- NGN only.

### Availability locking
- Not relevant. The order row and each store-and-item row are locked while a receipt posts, so two receipts can't over-receive or double the average cost.

### Empty, error and edge cases
- No orders: "No purchase orders yet. Raise one when an item is low." No lines: "Add at least one item." Supplier archived: refused on submit. Receiving nothing: "Enter what arrived on at least one line." No photo: "Take a photo of the delivery note." Item no longer in the store: refused with its name. A cancelled or closed order can't be received. A GRN already billed can't be billed again.

## Behind the scenes
- **Ledger:** receipt journal (`goods_receipt`) and the bill's GRNI lines as above.
- **Jobs:** approval expiry as for other kinds.
- **Files:** delivery note photos in the private bucket, like petty cash receipts.
- **PDF:** the purchase order A4 (`@react-pdf/renderer`).
- **Notifications:** approvals to the inbox; the PDF by email to the supplier.

## UI copy
**Purchase orders**, **New order**, **Submit**, **Send**, **Print**, **Mark as sent**, **Receive**, **Delivery note photo**, **Close order**, **Cancel order**, **Against a receipt**, "Ordered", "Received", "To come", "Received now", "Waiting for approval", "Part received", "₦… above what was received at the ordered price".

## Out of scope
- Requisitions, issues and transfers (brick 11); recipes; automatic reordering; changing prices at the gate; rejecting a delivery as a record (receive nothing); receiving offline; barcode scanning; supplier portals; foreign-currency orders; one bill for several receipts.

## Tests
- Service: draft, submit within and above limit, approval by another, refused for the raiser, limit re-checked, decline, expiry, cancel; send by email and print; receive part and full; over-receipt needs a reason and raises `received_over_order`; average cost for Q₀ > 0, Q₀ = 0 and Q₀ < 0 with the revaluation line; rounding; receipt journal balanced and its accounts; two receipts at once; close; bill against a GRN posts Dr GRNI and the variance, `bill_over_order` needs another approver, one bill per GRN; GRNI is a control account; property scoping and cross-organization.
- e2e (phone): Musa receives the demo order's rest at the gate with a photo. The golden thread's hop 6 test is renamed and checks the demo order.
- Accessibility lines for Purchase orders, an order and the receive screen, light and dark.

## Demo seed
One purchase order to Bariga Fresh Fish Ltd at Kora Victoria Island for the Kitchen store (tilapia and croaker), raised by Musa, approved by Tunde, sent, and part received with GRN-VI-0001 (stock and average cost moved, the receipt journal posted); the rest is still to come. A one-off `apps/api/src/seed/purchase-orders-once.ts` does the same on an already-seeded database, idempotently.

## Open questions
None.

## As built
Built 15 Dec 2026 (migration 0082). Where the build differs from, or settles, the spec above:
- **Status `pending_approval`** ("Waiting for approval") sits between `draft` and `approved` while a submitted order waits; DOMAIN lists it with `cancelled`.
- **The approver is picked by Vento**, not by the raiser: the first person at the hotel whose `purchase_order.approve` limit covers the total, GM, then finance, then group admin, then owner (`NO_ORDER_APPROVER` when nobody can). A ₦0.00 order from someone without the permission still goes to an approver.
- **Only the raiser** edits or submits a draft; Edit and Submit aren't offered to anyone else.
- **Expiry:** a request nobody answers in 30 days returns the order to draft (system audit `purchase_order.changed`, reason "Approval expired"), with the other approval kinds' expiry job.
- **Order date** is the calendar date it was raised in the hotel's time zone (not the business date); receipts, movements and journals use the business date.
- **Send** is allowed from approved, sent and part received (a resend or reprint). The email goes at send time, not through a job, while the order is held, so a cancel can't slip in and a failed email changes nothing; the audit records `emailed: true`, never the address. **Print** (and the PDF link) is for approved, sent, part received, received and closed orders only, never a numbered draft (declined, withdrawn, expired) or a cancelled one; "Approved by" prints only once it has been approved.
- **A receipt too small to count:** a received quantity whose issue units round to 0.000 (0.001 of a pack of 0.1) is refused with `RECEIVE_TOO_SMALL`, before the PIN.
- **Bill against a receipt:** its lines sit on 2030 with the category's department, described "item · GRN"; a line billed at ₦0.00 isn't shown on the bill but still clears its part of 2030 when approved. The bill's company is the hotel's company at the time it is entered. Closing an order when every receipt is billed is recorded as by "Vento". **A receipt taken while finance was off** has no receipt journal, so nothing for it sits on 2030: its bill's lines debit the category's stock account (1310 for food) with the received value instead, plus the same difference line, putting the stock on the books when it is billed.
- **Keys:** a goods received note's store, supplier and store items, and the receipt a bill, bill line or receipt movement points at, are composite keys within the organization (the last three hand-written in migration 0082, as the schema files would import each other). Member ids and the approval id carry no keys (decision 0018).
- **Q₀ < 0** is tested with a raw negative movement until brick 11's issues exist.
- **Screens:** the receive screen keeps what was typed and the photo in the tab's session storage (a photo too large to keep is left out). The receive screen has an **All n** button per line to fill what is still to come, and a line already received in full still has a box (anything typed there is over order and needs the reason). **Order …** on a store item links to New order with `?storeId=&itemId=` where `itemId` is the store item. **Against a receipt** has a Hotel picker when the person works at more than one hotel. Design departures are in `design/CHANGES.md`.
- **Not built:** a command-palette entry (the app has no command palette yet); New order has the N shortcut like Bills.
