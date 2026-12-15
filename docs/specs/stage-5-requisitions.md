# Requisitions and transfers

- **Status:** approved (15 Dec 2026, Stage 5 plan row 11; the plan names no ⚑ for this row). Where the build differs, see "As built" at the end.
- **Stage:** 5 (brick 11 of `stage-5-plan.md`; nothing here depends on brick 5, NRS e-invoicing, which is shelved)
- **Module:** Inventory & Procurement
- **Walkthroughs:** new `docs/journeys/requisition.md`: Tunde asks the Kitchen store for tilapia, Femi approves, Musa issues it on his phone; Musa sends rice and malt to Kora Ikeja GRA and Adaeze receives it two cans short. Golden thread hop 6 gains the requisition and issue.
- **Screens:** #14 Stores and requisitions (`Stores`), Stock count and transfers (`StockCount`); the requisition and transfer parts. **Requisitions** and **Transfers** pages under the Stores module, behind the `inventory` switch.
- **Decisions:** 0040 (Stage 5 choices), 0004 (ledger), 0021 (feature switches).

## Problem
At Kora the chef shouts to the storekeeper for a carton of fish, nobody signs for it, and the month's food cost is a guess. Rice moved to the Ikeja hotel leaves the Victoria Island books and arrives nowhere, and when two cans go missing on the way nobody hears about it.

## Persona and job
- **Head of department** (Femi for kitchen and bar, Grace for housekeeping, Sani for maintenance, Tunde for any), phone or laptop, daily: asks a store for what the department needs.
- **Approver** (Tunde; Femi for kitchen and bar), phone, daily: says yes or no.
- **Storekeeper** (Musa), phone in the store, daily: issues what was approved; sends stock to another store or hotel and receives what comes in.
- **Finance and owner** (Kunle, Adaeze): see food and beverage cost in the P&L without recipes, and a short transfer on the daily report.

## Success looks like
- Every item that leaves a store has a requisition, an approver and an issuer, three different people where the hotel has them.
- Kitchen and bar issues give the P&L a food and beverage cost the day they happen.
- Stock between stores or hotels is never lost silently: a shortfall is an exception with a value.

## User flow
1. Stores › **Requisitions** › **New requisition**: hotel Kora Victoria Island, store **Kitchen store**, department **Kitchen**; add Tilapia (whole) 4 kg; **Submit** (Tunde). It reads Submitted and waits for Femi.
2. Femi (phone): Requisitions › **To approve** › RQ-VI-0001 › **Approve** (PIN). It reads Approved.
3. Musa (phone): Requisitions › **To issue** › RQ-VI-0001: each line shows asked and already issued and an empty "Issue now" box; types 4; **Issue** (PIN). It reads Issued. The Kitchen store's tilapia is now below its reorder level (8 kg against 12).
4. Musa: Stores › **Transfers** › **New transfer**: from Main store (Kora Victoria Island) to Main store (Kora Ikeja GRA); Rice (50kg bag) 2, Malt drink (can) 48; **Send** (PIN). TR-VI-0001 reads On the way.
5. Adaeze at Ikeja: Transfers › TR-VI-0001 › **Receive**: sent and an empty "Received" box per line; 2 and 46; reason "Two cans crushed in the bus"; **Receive** (PIN). It reads Received · 2 short; the owner's report shows **Transfer short**.

## Acceptance criteria

### Main path
- **Requisition:** hotel, the store it asks (any active store of that hotel), the requesting **department** (`kitchen`, `bar`, `housekeeping`, `maintenance`), lines of item (stocked in the store) and quantity in issue units (`numeric(14,3)`, more than 0 after rounding, else "Enter more than 0"), and an optional note. Numbered `RQ-{hotel code}-0001` per hotel on submit. Statuses (DOMAIN): `draft → submitted → approved → issued`, plus `cancelled` (with a reason, by the raiser before approval or by an approver before anything is issued) and a **decline** (approver, with a reason) that returns it to draft with the comment.
- **Approve:** `requisition.approve`, never the raiser, with a PIN. The GM (and owner, group admin) approve any department; a member whose role is `fnb_manager` approves only kitchen and bar requisitions (`NOT_YOUR_DEPARTMENT`). No amount limit and no approvals inbox kind: the requisition page and the **To approve** filter are where it waits.
- **Issue:** `stock.issue`, never the raiser (`ISSUER_IS_REQUESTER`), with the issuer's PIN. Per line "Issue now" up to what is still to issue; part issues allowed. It reads **Issued** when every line is fully issued, or when the issuer ticks **Nothing more to come** (the rest is not issued; recorded). Each issue is one append-only record with its lines.
- **Issuing more than on hand is refused** ("Not enough Tilapia (whole) in the Kitchen store. Issue less, or count the store first.", `NOT_ENOUGH_STOCK`), without saying how much is there (brick 9: the storekeeper never sees quantities on hand). Why refuse rather than go negative: a store can't hand over what it hasn't got, so a refusal means the record is wrong and a count fixes it; and negative stock has no cost to issue at.
- **Issue movement and value:** an `issue` movement per line, quantity −q at the store's average cost A at the moment of issue; line value = q × A rounded once, half-up, to kobo. Average cost doesn't change.
- **Issue journal** (source `stock_issue`, one per issue, the hotel's business date, posted only when `finance` is on too, like counts): per line **Dr** the item category's **cost** account, **Cr** its **stock** account (brick 9 mapping), each for the line value, by hotel and the requesting department's ledger department (kitchen → `food`, bar → `beverage`, housekeeping → `rooms`, maintenance → `maintenance`). So food and drink issued to the kitchen and bar land on 5110 Cost of food and 5120 Cost of beverage (F&B cost of sales), e.g. 4 kg tilapia at ₦4,800.0000 = Dr 5110 food ₦19,200.00, Cr 1310 ₦19,200.00. Balanced, append-only; an unmapped category goes to Suspense.
- **Transfer:** from a store to another store of the same hotel, or to a store of another hotel of the **same company**; lines of item (stocked in the sending store) and quantity in issue units (more than 0). Numbered `TR-{sending hotel code}-0001`. Statuses: `sent → received`, plus `cancelled`. There is no draft: **Send** moves the stock.
- **Another company is refused:** the destination list holds only the same company's hotels, and the API refuses any other ("Transfers between companies aren't in Vento yet", `TRANSFER_OTHER_COMPANY`). Sending to the same store is refused.
- **Send** (`stock.transfer` at the sending hotel, PIN): sending more than on hand is refused as for issues. A `transfer_out` movement per line, −q at the sending store's average cost A_s, value V_s = q × A_s rounded once to kobo. The sending store's average cost doesn't change.
- **Receive** (`stock.transfer` or `stock.receive` at the receiving hotel, PIN): per line "Received" from 0 up to what was sent (more is refused: "Receive up to what was sent. Count the store if more came."); anything below needs a reason. A `transfer_in` movement per line with received quantity r at A_s, value V_r = r × A_s rounded once. An item not yet in the receiving store joins it (no levels). One receipt per transfer: it is then Received.
- **Average cost at the receiving store** (brick 10's formula; a transfer in is a receipt, the only other time average cost moves), with its on hand Q₀ and average A₀ before, r and V_r:
  - Q₀ > 0: A₁ = (Q₀ × A₀ + V_r) ÷ (Q₀ + r), with `Decimal`, rounded once half-up to 4 places.
  - Q₀ = 0 (or the item is new to the store): A₁ = V_r ÷ r (= A_s to 4 places).
  - Q₀ < 0: can't arise, since issues, sends and counts never take a store below zero; if it does (old data), brick 10's revaluation rule applies.
  - r = 0: no movement on that line and no change.
- **Shortfall:** short value = V_s − V_r (the difference of the two rounded values, so the books balance to the kobo). A transfer received with any short line is the exception **`transfer_short`**.
- **Transfer journals** (source `stock_transfer`, posted only when `finance` is on too; the company's ledger is by hotel):
  - **Between hotels, on Send** (sending hotel's business date): per line Dr the category's stock account by the **receiving** hotel, Cr the same account by the **sending** hotel, V_s each, department by category (brick 9). The company's stock account total doesn't move; the value moves hotel.
  - **Same hotel:** no journal on Send (same account, same hotel; the lines would net to zero).
  - **Shortfall, on Receive** (receiving hotel's business date): Dr the category's cost account, Cr its stock account, the short value, by the receiving hotel and the category's department (as a count shortage). With no shortfall, nothing posts on Receive.
- **Stores and ledger agree:** the Stores page's "Stores ₦… · ledger ₦…" per company and stock account adds stock on the way ("Stores ₦… (₦… on the way) · ledger ₦…"), since a sent transfer has left one store's quantity and not yet reached another's.
- **Cancel a transfer** (sender or anyone with `stock.transfer` at the sending hotel, before it is received, with a reason): reversing `transfer_out` movements at the same cost and, between hotels, a reversing journal. The sending store's average cost doesn't change.

### Organization isolation
- Every new table has `organizationId` and composite foreign keys `(organization_id, …)` to its store, item, hotel and requisition; another group's ids give "not found".

### Property scoping
- A requisition belongs to its hotel; an issue needs access to it. A transfer is seen by members of either hotel; Send and Cancel need the sending hotel, Receive the receiving hotel. A member limited to one hotel can't read another hotel's requisitions or transfers by id.

### Permissions, limits and approvals
- `requisition.raise` (F&B manager, GM; also `housekeeping_supervisor`, `maintenance`; owner and group admin): create, edit and submit their own drafts, cancel their own before approval. Allowed in a PIN session.
- `requisition.approve` (GM; F&B manager for kitchen and bar only; owner and group admin): approve or decline with a PIN, never their own. Not on a shared device.
- `stock.issue` and `stock.transfer` (GM, F&B manager; also `storekeeper`; owner and group admin): issue, send, receive, cancel a transfer, with a PIN. Allowed in a PIN session on a shared device.
- Brick 9's rule holds: average cost and values (issue values, transfer values, short value) are shown only with `stock.approve_count` or `ledger.view`; others see items and quantities only.
- No limits: the control is three people and the exception.

### Audit events
- `requisition.created/changed/submitted/approved/declined/cancelled`, `stock.issued` (lines, quantities, values, "nothing more to come"), `transfer.sent`, `transfer.received` (lines, short quantities and value, reason), `transfer.cancelled` (reason). Each with the hotel's business date and device.

### Leakage exceptions
- **`transfer_short`** on the receiving hotel's owner report: "TR-VI-0001 · Main store → Kora Ikeja GRA · 2 short · ₦800.00 · received by Adaeze". Requisitions add none: the issuer, approver and requester being different people is the control.

### Offline behaviour
- Needs a connection. The issue and receive screens keep typed quantities on the device until submitted.

### Business date
- Movements and journals use the hotel's business date (the sending hotel's on Send, the receiving hotel's on Receive); requisition and transfer numbers carry the calendar date raised.

### Tax lines
- Not relevant.

### Foreign currency
- NGN only.

### Availability locking
- Not relevant. Each store-and-item row is locked (in a stable order) while an issue, send, receive or cancel posts, and the requisition or transfer row is locked, so two issues can't over-issue or take a store below zero, and a transfer can't be received twice.

### Empty, error and edge cases
- No requisitions: "No requisitions yet. A department asks its store here." No transfers: "Nothing sent between stores yet." Submit with no lines: "Add at least one item." Archived store or item: kept in history; not offered for new requisitions or transfers; an approved line for an archived item can still be issued. Stores switch (`inventory`) off: the pages are hidden and the API refuses. A requisition or transfer with nothing left to do shows no action buttons. Replaying an issue, send or receive with the same idempotency key returns the first result.

## Behind the scenes
- **Ledger:** `stock_issue` and `stock_transfer` journals as above, balanced per company, append-only.
- **Jobs:** none.
- **Notifications:** none beyond the lists' filters (To approve, To issue, To receive).

## UI copy
**Requisitions**, **New requisition**, **Submit**, **Approve**, **Decline**, **Issue**, "Issue now", "Asked", "Issued", "Nothing more to come", **Transfers**, **New transfer**, **Send**, **Receive**, "On the way", "Sent", "Received", "Short", "Reason for the difference", "Transfers between companies aren't in Vento yet", "Not enough … in the … Issue less, or count the store first."

## Out of scope
- Recipes and stock deducted by sales; transfers between companies (intercompany); approval limits or an inbox kind for requisitions; par-level automatic requisitions; returning issued stock to a store (count the store); receiving a transfer in several parts.

## Tests
- Service: draft, submit, approve by another, refused for the raiser, F&B manager refused for housekeeping, decline back to draft, cancel; issue part and full, "nothing more to come", refused for the raiser, refused beyond on hand without revealing it, quantities rounding to 0 refused; issue journal Dr cost Cr stock by department, balanced, rounding; two issues at once; send same hotel (no journal) and between hotels (journal by hotel), another company refused; receive full and short with `transfer_short` and the short journal; receiving average cost for Q₀ > 0 and Q₀ = 0; cancel; Stores vs ledger with stock on the way; no journals with `finance` off; idempotent replay of issue, send and receive; same-org property scoping (a one-hotel member can't read or act on another hotel's requisition or transfer) and cross-organization.
- e2e (desktop and phone): Femi approves and Musa issues on a phone; send and receive a transfer.
- Accessibility lines for Requisitions, a requisition, Transfers and a transfer, light and dark.

## Demo seed
At Kora Victoria Island, **RQ-VI-0001**: Tunde asks the Kitchen store for 4 kg of tilapia for the Kitchen, Femi approves, Musa issues it (Dr 5110 ₦19,200.00, Cr 1310), so tilapia falls to 8 kg against a reorder level of 12. Kora Ikeja GRA gets a Main store (set up by Adaeze, no opening stock), and **TR-VI-0001** sends 2 bags of rice and 48 cans of malt from Victoria Island's Main store; Adaeze receives 2 and 46 ("Two cans crushed in the bus"), a `transfer_short` of ₦800.00. A one-off `apps/api/src/seed/requisitions-once.ts` does the same on an already-seeded database, idempotently.

## Open questions
None.

## As built
Built 15 Dec 2026 (migration 0083). Where the build differs from, or settles, the spec above:
- **Approve** also needs a personal sign-in (`requisition.approve` joins the permissions a PIN session on a shared device never has), and the F&B manager rule is by role: someone whose role is `fnb_manager` is refused other departments with `NOT_YOUR_DEPARTMENT`, before the PIN is checked.
- **Cancel** is open to the raiser while it is a draft or submitted, and to an approver (not the raiser, F&B manager for kitchen and bar only) while it is submitted or approved with nothing issued; after any issue it is `REQUISITION_NOT_CANCELLABLE`.
- **Nothing more to come** with nothing typed closes a part-issued requisition; on a requisition with nothing issued yet it is refused (`ISSUE_EMPTY`). An issue of a line asks for no more than is still to issue (`ISSUE_TOO_MUCH`). A store item taken out of the store (an import undone) can't be issued; an archived item or store still can.
- **Request date** and a transfer's **sent date** are the calendar date in the hotel's time zone; issues, movements and journals use the business date.
- **Receive** refuses a hotel the member doesn't work at with "Someone at Kora Ikeja GRA receives this transfer." and cancel at the receiving hotel with "Someone at …, which sent it, cancels this transfer." (both `FORBIDDEN`). An item taken out of the receiving store is brought back when a transfer brings it in.
- **Receiving average cost:** a line received as 0 leaves the item as it was; any revaluation of stock already below zero posts with the short journal (brick 10's rule).
- **Cancel a transfer** posts the reversing journal (source `reversal`, reversing the Send journal) whenever there was a Send journal, even if `finance` has been switched off since.
- **Stores and the ledger:** stock on the way is counted per company and stock account from transfers still `sent`, at their lines' sent value; the stores figure shown is what the stores hold, with "(₦… on the way)" beside it, and the difference is (stores + on the way) − ledger.
- **Screens:** Requisitions and Transfers are pages under Stores (buttons on the Stores page), lazy-loaded; a member who only raises requisitions (housekeeping supervisor, maintenance) gets Stores in the menu and lands on Requisitions. The issue and receive screens keep what was typed in the tab's session storage. The transfer list's filter is **Show**: All transfers, To receive here, On the way, Received, Cancelled. Design departures are in `design/CHANGES.md`.
- **Not built:** a print of the issue slip or the transfer note; a command-palette entry (the app has none yet); New transfer has no keyboard shortcut.
