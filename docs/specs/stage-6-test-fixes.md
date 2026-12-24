# Vento Hotels: fix brief from end-to-end testing

**Status: done.** All seven bricks are built (brick 7, 24 Dec 2026, was the last); each brick's "as built" notes are below.

Source: manual end-to-end test of the local dev build (localhost:5180, Vite + TanStack Router), 23 Dec 2026, signed in as Adaeze Okafor (Owner), hotel Kora Victoria Island, business date 23 Dec 2026.

## How to use this brief

- Fix in the order of the priority groups below. Each item has an ID (kept from the test report), what happens, how to reproduce it, and what done looks like.
- Before changing code for an item, reproduce it. If you can't, say so and skip it rather than guessing.
- Add or extend a test for each fix where the project has tests for that area (unit for maths and validation, Playwright for flows).
- Don't fix D27 or D41. Both were withdrawn on retest and are not bugs.
- Several items share a root cause. Look for these patterns and fix them once:
  - **Stale data after a mutation (D4, D46):** the server data (React Query or the loader cache) isn't invalidated after payments, extensions and room moves.
  - **Validation (D2, D3, D19, D23, D25, D36, D38, D52):** errors are missing on some fields, shown one at a time, not scrolled into view, or shown before the user acts.
  - **Counts (D6, D7, D8, D49):** one module counts the same thing differently from another. Use one shared selector or query per figure.
  - **Masking (D45, D54):** personal data is masked in some places but not others.

## Bricks (one branch and PR each, in this order)

| # | Branch | Items |
| --- | --- | --- |
| 1 | `stage-6/fix-payments` | D1, D2, D3, D18, D17/D57, D55, D4, D15, D29, D23, D44; steps-to-cut 2, 4 (5 moved to brick 3) |
| 2 | `stage-6/fix-approvals-stores` | D42, D35, D43, D36, D38, D39, D37, D34, D51 |
| 3 | `stage-6/fix-booking-checkin` | D40, D5, D53, D12, D16, D19, D24, D25, D26, D52, D21, D20, D22; steps-to-cut 1, 5 |
| 4 | `stage-6/fix-counts-stale` | D6, D7, D8, D14, D49, D47, D46, D13, D28 |
| 5 | `stage-6/fix-privacy` | D45, D54 |
| 6 | `stage-6/fix-pos` | D10, D56, D9; steps-to-cut 3; POS copy in D32/D58 |
| 7 | `stage-6/fix-layout` | D11, D30, D33, D59, D60, D31, D48, D50, rest of D32/D58, the three unnumbered UI notes |

**Decision for D42/D35 (owner, 23 Dec 2026):** one rule for bills, purchase orders and requisitions: nobody approves their own request, **except the owner**, who self-approves (logged as self-approved and listed on the owner's report, as decided 15 Dec). The bill form's message states the rule for the person in front of it.

**Brick 2 as built (decision 0047):**
- **D42/D35:** bills and orders are asked of someone else within the raiser's limit too (`OWN_BILL_NEEDS_ANOTHER`); the owner's own are self-approved and listed on the owner's report. The owner's limit (none) no longer reads "You can't approve bills".
- **D35:** each requisition line shows on hand and warns when the ask is more than the store holds. A storekeeper or housekeeping supervisor (blind counts) gets no check as they type and sees only "More than the … has" on a raised requisition's lines (review: trying quantities would give the count away). It's a warning; Issue still refuses more than on hand. The owner's own requisition is still self-approved (0041).
- **D43:** the same supplier and invoice number, ignoring capitals and spaces, is warned as it is typed and still **refused** on save (unique index), rather than allowed with a reason. Allowing a second bill with the same number would let a duplicate invoice be paid twice, so the existing block stays.
- **D34:** service charge is held back for a reason when days worked are under 50% of the roster's shifts (or days employed up to the hotels' business date with no roster); an override is listed on the owner's daily report.
- **D51:** a market rate more than the group's tolerance (default ±20%, `group_settings.market_rate_tolerance_percent`) from the CBN rate needs **Save anyway**.
- **D36/D38/D39/D37:** every field error shows at once when the person acts, including a repeated one; Send checks stock before the PIN for those who see stock (blind counters after it); the requisition page says who approves or issues instead.

**Brick 3 as built (decision 0048):**
- **D40:** the server's Undo already restored the price, its derived plans and the channel push. The tester's click never reached it: the toast holding **Undo** closed after 4 seconds. The toast now stays 15 seconds, and the calendar keeps a "Last change: …" line with **Undo** until the next change. A service test checks the push for the reverted price.
- **D5:** past the free-cancellation deadline, Room & rate and the confirmation say "no free cancellation · cancelling charges first night, ₦X" instead of a deadline in the past.
- **D53:** a passport that expired before arrival stops Continue at check-in and walk-in. A GM (`guest.expired_passport`) can accept it with a reason, which is audited. The owner asked for duty and night managers too; Vento has no such roles, so the owner or a group admin grants it to the role those people hold in Settings › Permissions and limits. A reused earlier registration's passport counts, even with its fields left out. The server refuses it too. Other expiry dates still only warn.
- **D12:** no rule blocks words like "test". The cause was a missing town putting "Enter the guest's home address" on a filled street. Each field now says its own problem ("Enter the town or city").
- **D16:** "Pick a date from 23 Dec 2026 on", the date written out.
- **D19, D25, D52:** booking Guest, check-in Registration and ID, and the group booking show no error until Continue or Book. Then every problem shows at once, the screen goes to the first and focuses it, and each clears when fixed. A skipped ID photo's error sits on its reason.
- **D24:** the walk-in starts on a plan the stay can book (the base plan unless it has a minimum stay or closure, then the first plan without one), so Check in isn't held by a restriction nobody chose.
- **D26:** New reservation opens on Arrival, not Discard draft.
- **D21, D20, D22:** Room & rate's collapsed "from" follows Excl./Incl. taxes. Review shows Excl. taxes and Incl. taxes columns. Modify and Extend show each night all-in, with "of which" before the taxes inside it.
- **Steps-to-cut 1:** where check-in says "not covered", **Take payment** sits beside Pay later. The final button reads "Take ₦X and check in" and checks in as soon as the payment covers the stay. The cover rule is unchanged.
- **Steps-to-cut 5:** Charge late check-out is prefilled from the hotel's rule on the last night's room rate: 50% until 18:00, 100% after (the owner's rule), stored per hotel with an effective date (`late_check_out_rules`, migration 0097). Room only, without meals (owner, 23 Dec). The desk can change it; less than the rule needs a reason and is on the owner's report as a discount (enforced on the server). The settings card to change the rule comes later, in polish (owner, 23 Dec; `polish-backlog.md`).

**Brick 4 as built:**
- **D6:** the cause was two rules: night audit counted confirmed stays due on or before the business date, the front desk and Home only those due on it (the seed's arrival due 22 Dec, never marked a no-show, made 25 against 24). One rule now (`front-desk/arrivals.ts`): an arrival still to come is confirmed and due on or before the business date. The desk lists an earlier one with "Due 22 Dec" so it can still be checked in; night audit lists it to mark.
- **D7:** the board counts rooms, not guests: vacant rooms an arrival still to come is booked into (not those without a room, nor a room whose guest leaves today). It keeps that figure and says so: "17 empty rooms with an arrival due", chip **Arrival due**. It uses the same arrival rule as the desk.
- **D8:** the maintenance board counted only rooms a work order had put out of order; 503 had none. One read (`rooms/out-of-order/tonight.ts`) for the desk, Home, housekeeping and maintenance.
- **D49:** Mark clean on the housekeeping board marks the shift's assignment done, or records one done by the person who marked it, so the room is on Inspections; Undo takes it off. `room.status_changed` is still written, with `room.cleaning_done` beside it. Mark clean on the desk's tape chart and day list doesn't queue (a desk agent's mark would otherwise hold the room as theirs and stop the supervisor assigning it). Owner, 23 Dec: Mark dirty on the board for a room done or inspected sends it back to the attendant (assignment back to `pending`, off Inspections; a done the marker recorded for themselves is removed), written into `room.status_changed` as `assignment`; Undo of a board Mark clean records the same. An overdue arrival whose departure has come too is still listed on the desk (Due badge) and in night audit for a no-show, but holds no room on the housekeeping board.
- **D14:** both are true. Finance reads the books, which start on 1 Dec (opening balances and the first night audit); Analytics reads closed days and the old system's past figures from before go-live. Finance now says "Books start 1 Dec 2026: nothing earlier to compare".
- **D47:** stays, Last stay and Total spent count checked in or out only; Guest since is the earlier of the first such stay and the profile's creation.
- **D46:** Extend (Modify, the tape chart's extend) and room moves refresh every stay screen (`stayKeys`, now with approvals, Home and night audit).
- **D13:** the cause of "never closes" was Sonner pausing while the pointer rests on its stack, which sat over Save and Cancel. One toaster (`components/ui/toaster.tsx`): top right under the top bar, 5 seconds unless a toast sets its own (Undo, Reload). The saved-offline toast has one id and is cleared when the outbox has nothing of the person's left. Sheets and dialogs are modal `<dialog>`s in the top layer with the page inert, and a toast raised under one was hidden behind the backdrop (seen on Report a fault): the toaster now lives in the innermost open dialog (`components/ui/modal-stack.ts`), moved as dialogs open and close, and sits below that dialog's Close button.
- **D28:** "Saved on this device" everywhere; the work orders board drops its own banner and puts its sentence in the app's (`useOfflineNote`); a fault queued offline shows at the top of Open as **Pending**. Other pages still show a page line under the app's banner when offline (no clock, so no clash); folding those in is left for the layout brick.

Note: the local demo data was changed during testing (test bookings, payments, a PO, a requisition, a payroll draft). Reset the seed before reproducing count-related bugs.

**Brick 5 as built:**
- **D45:** the full guest phone and email left the API on the reservation detail and a group's contact, and the travel agent's phone on its list and page. Each answer now carries `maskedPhone` (and `maskedEmail` for guests) instead. **Show** on the reservation's Guest card (`reservations.guestContact`, `reservation.manage` at its hotel, as on the profile) and on the agent's Details (`travelAgents.contact`, any agent reader) returns the whole value with `Cache-Control: no-store` and writes `guest.contact_viewed` (on the reservation, in its Activity) or `travel_agent.contact_viewed`, with masked values only. Another hotel's or another group's record is "not found". The agent's edit sheet starts with the phone blank ("Leave blank to keep +234 809 ••• 0143"), so a phone can be replaced but not removed there. The profile's existing Show (`guests.contact`) is now uncached too. All Show calls are rate limited, 120 an hour per member. The inbox's chat number is masked too (review): replies are sent from the server, and New reservation from a chat leaves Phone empty ("Leave empty to use the chat's number, +234 809 ••• 0423"); the booking's guest kind `chat` makes the server copy the number from the conversation (same checks as the chat's Booked line). Show keeps the whole value in the page's state only, not in the query cache. Left as they are: the printed registration card (the guest signs their details), corporate account and supplier contact phones (businesses, not in D45).
- **D54:** employee pages showed the whole account number to `employee.pay_view` and the phone to every reader. The answer now has the phone masked and the bank as name, last 4 digits and account name. **Show** (`employees.reveal`) returns the phone for anyone who reads employees at one of the employee's hotels, and the account number only with `employee.pay_view` (no new permission: it already names HR, finance, owner and group admin) and access to all of the employee's hotels, as for a bank change; uncached, audited as `employee.phone_viewed` / `employee.bank_viewed` (bank and last 4 only). The edit dialog's phone starts blank and blank keeps it; `employee.changed` audits phone and email masked (they were in full before). The payroll bank file still has whole numbers (the bank needs them), behind `payroll.pay` and audited as `payroll_run.exported`.

**Brick 6 as built:**
- **D10:** the bill dialog showed tax lines only for a check the server had already billed, and the printed bill was made from the tablet's copy before the server answered, so it never had them. The tax calculation the server froze at Print bill is now one shared function (`checkTaxes` in `pos-bills.ts`, through `taxLines`, as folios and Post charge): each tax category's lines backed out on the net, each line rounded once, half-up, summed by tax in bill order. `pos.menu` carries the rules in force on the hotel's business date (`taxRules`, null when taxes aren't set up), saved on the tablet with the menu, so the dialog and the printed bill and receipt list "Includes · Service charge 10% · VAT 7.5% · Lagos consumption tax 5%" before billing and offline. Once billed, the server's frozen breakdown is shown. Bills now store each line's rate (`ratePercent`; older bills show the name only). Before taxes stays over the total and Rounding under the lines when there is any, so the bill ties out. The menu says which business date its rules are for (`taxRulesDate`) and the floor carries the hotel's (`businessDate`): when they differ online, the tablet fetches the menu again. The bill command keeps what was printed (`printedTaxes`); if the server froze other lines when it synced, the item stays in the sync queue as **Changed meanwhile** asking for a reprint (`billReprintMessage`).
- **D56:** a split gave every new check 1 cover and left the original's alone, so 3 covers split by seat (1 + 1 + 3) merged back as 4. Covers now move with their seats (`splitCovers`): a part takes one cover per seat whose items all move to it, the original keeps the rest, and the original always keeps at least one, a part of shared items only has 0 (`pos_checks_covers` now allows 0, migration 0099; owner's default, 23 Dec), so the covers always add up and a merge (`mergedCovers`, at most 20) restores them. The tablet's offline preview does the same. `pos_check.split` and `pos_check.merged` record covers before and after.
- **D9:** amber meant "open over 25 minutes with nothing sent"; tables 7, 8, 14 and 3 had sent orders, so none were, however long ago. Owner, 23 Dec: amber when nothing has been sent for 25 minutes since seating or the last Send, whichever is later (`lastActivity`, `POS_WAITING_MINUTES`, an operational constant: there is no setting for it). Room-service orders are amber once open over 25 minutes (`roomOrderWaiting`).
- **Steps-to-cut 3:** a tap on a seated table opens its order on every screen size (a table with two checks lists them). The side panel shows on hover or keyboard focus (it is a polite live region), and a long press (500 ms) on touch shows the check, in a dialog on a phone. Each seated table is described by a visually hidden summary of its check, and the one in the panel has `aria-current`. A long press called off clears itself, and a keyboard Enter is never swallowed. Tables stay at least 64px tall.
- **D32/D58 (POS and shared):** night audit's "Taxes in force" lower-cased the first letter of every tax but VAT ("lagos consumption tax 5%"); only service charge is lower-cased now. The split list printed the seat twice ("Seat 1 · Seat 1 · …"). A report's no-access title lower-cased "P&L"; labels with capitals after the first letter keep them (`inSentence`). The booking-site wording is left for brick 7.

**Brick 7 as built (the last brick; the whole brief is done):**
- **D11:** all three desk tabs overflowed at 1280px (Arrivals 1141px of 934, Departures 997, In house 1022), not only Arrivals at 1348px. The Stay column is two lines (dates, then nights and guests, `stayParts`), and Guest and Notes take what's left and truncate with the full text on hover. Each tab fits 1280, 1366 and 1440 with no sideways scroll; below 1280 the table still scrolls inside its card.
- **D59:** the J/K row was a 40% tint of the brand's soft colour. It is now a 2px brand outline inside the row (4.0:1 against the tint in light and dark) on a 50% tint, which keeps the muted text over 4.5:1.
- **D30:** the Revenue tile at 1314px had 189px for a 217px figure. A tile figure over 13 characters (`₦9,999,999.99`) is 22px instead of 28px, in every `StatTile`.
- **D33:** the greeting's line height was lost: `cn()` drops a `leading-*` placed before a `text-*` size, so the 46px greeting sat on the body's 20px line. The line height now follows the size (and the same fix in `StatTile`). `/guests/merge` without two profiles (and while loading or on an error) had no heading; the heading shows in every state, and the accessibility scan opens that state.
- **D60:** Enter picked only an option reached with the arrow keys. Once the results are for what's typed, the top match is highlighted and Enter picks it, in the corporate account picker and the travel agent picker alike.
- **D31:** M was already Room move on the tape chart's bar and the front desk, so Modify takes **E** on the reservation page too, and the reservation page's Room move gains **M** (both shown on their buttons and in `aria-keyshortcuts`). The front desk's shortcuts list is unchanged (it has no Modify).
- **D48:** every field starts on the kept profile unless it has no value and the other does (`defaultChoices`). **Profile to keep** adds, for same-named profiles, the first fact that differs: last stay, ID on file, which contact it has, then when it was added (`profileChoiceLabel`; the masked ID itself isn't in the compare data, so "ID on file" stands in). Nationality shows the country's name.
- **D50:** "Assistant is answering" means the assistant answers this chat (on, no handler, not handed over); a turn that ends without a reply (the model not set up on the server, the booking site or channel off, the daily limit, a lost job) left it there for good. A pg-boss job every minute (`assistant.no_reply`, `assistant/no-reply.ts`) hands over a chat whose newest guest message has waited past the hotel's **Hand over after** (`assistant_settings.hand_over_after_minutes`, default 10, 1–120, migration 0102) with no turn for it: reason `no_reply` ("no answer in time"), a system line, unread for staff, audited as `conversation.handed_over_no_reply` by Vento. The guest isn't messaged (whatever stopped the reply may stop that too). The setting is on the assistant's settings page and in `assistant.settings_changed`.
- **D32/D58 (rest):** the booking site said "Prices include VAT and taxes"; it now says "include taxes and service charge" (the room list, each plan's total, both payment lines, the multi-room step), as the app's own labels do. Nothing else of D32/D58 was left.
- **UI notes:** the sidebar scrolls the current item into view above its fade (Finance at 1348×896 was 49px below the visible menu). `SelectField` is 36px with Field's text from `lg` (it was 44px beside 36px text fields on check-in's Registration and everywhere else); phones and tablets keep 44px selects. A folio payment's words are indented after its checkbox rather than the whole row, so the checkboxes line up, and each row's actions sit under its words.
- **D28 follow-up:** the remaining pages with an offline line of their own (most with their own "Offline since" time) now put their sentence in the app's one banner through `useOfflineNote`: Finance (overview, bills, suppliers, petty cash, bank, tax, ledger, reports), stores, purchase orders, requisitions and transfers, payroll, employees, rosters, attendance, leave, travel agents, guests, corporate accounts, matching, cash, deposits, night audit, tape chart, front desk, folio, housekeeping board, power log, lost and found, rates, settings, reservations, approvals, inbox, analytics and leakage. The sync queue keeps its explanation without a second time. Lines inside a dialog, a popover or the chat composer stay where they are.
- **Review round:** `cn()` keeps a `leading-*` beside a font size (tailwind-merge's `font-size` group no longer conflicts with `leading`), so the class reordering in `StatTile` and the greeting is gone. Every text field and select is 44px with 16px text on a touch screen (phones and touch tablets) and 36px with a mouse (`pointer-fine:`). The no-answer check only looks at guest messages under a day old, oldest first, where the assistant would answer (its add-on on, the booking site up, the reply window open), with a partial index for it (`conversations_waiting_idx`, migration 0103). Offline notes stack (the newest mounted shows; closing one brings the one under it back) and carry the page's own load time: "Last updated 14:32", "Room readiness is as of 14:32" on the front desk, after "Since 14:20" from when the connection dropped. Folio rows without a checkbox keep its column when any row has one, and payments sit one step further in. The front desk's J/K row is marked only after J or K or while focus is in the table; the action column stays in view when the table scrolls sideways; the rate plan has its own line on Arrivals and the phone cards; the search reads "Guest, room or booking". Home shows the calendar date and, while night audit hasn't run, "Business date 23 Dec" beside it. Hand over after is read-only with a note while the assistant is off.


**Privacy gaps (after brick 5's security review):**
- **Phone search:** guest search while booking, the reservations and guest lists, employees and the inbox matched any part of a number, so a masked number could be read a digit at a time. Now only the whole number or its last 7 digits or more (`phoneSearchKey` in `@vento/shared`, `privacy/phone-search.ts`): spaces, dashes and brackets are ignored, a Nigerian `0` plus 10 digits or a `00` prefix is dropped, any other 0 is a digit ("0900123" is the last 7 of +44 7700 900123). The guests' `search` column now holds names only, no phone or email (migration 0105 rebuilds it and its trigram index; it rewrites the guests table, so on large groups it runs in a quiet window). The booking's guest search says "Search a phone by the whole number or its last 7 digits or more, or an email by the whole address." when too few digits are typed.
- **Phone and email search limit (owner, 24 Dec 2026):** the mask shows 7 of a Nigerian number's 10 digits, so 1,000 searches of the last 7 could find a known guest's number. The mask stays; searches by a phone (7+ digits) or a whole email are counted in Postgres (`privacy/search-limit.ts`, `reveal_counts` kinds `phone_search_hour`, `phone_search_10m`): 30 an hour and 10 per 10 minutes per member, 150 an hour per group (each member counted up to 30, so one person can't use up the group's). Name searches aren't counted. The router counts guest search, the guest list, the reservations list, the inbox and employees. Over the limit: TOO_MANY_REQUESTS ("You've searched a lot of phone numbers and emails. Search by name, or try again later.") and `guest.phone_search_limited` (member, device, which window; no values), at most once an hour per member.
- **Email search:** any part of an email found a guest, so a masked email could be worked out a letter at a time. Now only the whole address, ignoring capitals (`emailSearchKey`, `lower(email) = lower(text)`), in guest search, the guest list and the reservations list, counted with phone searches.
- **A picked guest's contact:** a new permission, `guest.edit` ("Change a guest's phone or email": front desk, GM, owner and group admin by default; not the revenue manager). Without it, a booking that picks a guest ignores a different phone or email (the name and nationality still correct the record), and the profile's Edit refuses them ("Only front desk, GMs and the owner can change a guest's phone or email. Ask your GM."). The booking's fields are locked with "Keeps +234 803 ••• 4567. To change their phone, edit the guest."; the profile's are locked too. Changes are audited (`guest.changed`, `guest.updated`) with before and after masked, as before.
- **The Show limit** was a map in the API's memory, reset by a restart and per instance. It is now a Postgres counter (`reveal_counts`: one row per member per clock hour, an upsert per Show, so two at once count one after the other; rows over a day old are cleared by the group's next first-of-the-hour Show). One allowance of 120 an hour covers every Show (it was one for contacts and another for employees), with 60 per 10 minutes so the end of one hour and the start of the next can't give 240 at once. Each reveal counts after its permission check (a refused permission uses no try); a refused try counts too. A refused Show audits `privacy.reveal_limited` (member, device, which window; no values) at most once an hour per member. A booking that kept a picked guest's phone or email returns `contactKept`, and the sheet says "Their phone on file was kept. To change it, edit the guest." The printed purchase order keeps the supplier's whole phone: it goes to the supplier itself.
- **Employee statutory numbers:** the tax ID, pension and NHF numbers came whole to pay readers. The answer now carries `maskedTaxId`, `maskedPensionNumber`, `maskedNhfNumber` (`••••0001`); **Show** (`employees.reveal` with `taxId`, `pensionNumber`, `nhfNumber`) needs `employee.pay_view` and every one of the employee's hotels, like the account, and records `employee.statutory_viewed` with the field and its masked value. The payroll files still carry whole numbers (the PFA and the bank need them), behind `payroll.pay`.
- **Suppliers and companies:** a supplier's phone and account number and a corporate account's contact phone came whole. Answers carry `maskedPhone` and `accountLast4` (suppliers, with `can.showBank`) and `maskedContactPhone` (accounts). **Show**: `suppliers.reveal` (phone: any supplier reader; account: `bill.pay` or `finance.setup`, so not the storekeeper or GM by default) audited as `supplier.phone_viewed` / `supplier.bank_viewed`; `corporate.contact` (anyone who can open the account, same hotels) audited as `corporate_account.contact_viewed`; uncached, masked values only. Edit forms start the phone and account number blank ("Leave blank to keep ••••4471"); clearing the bank and account name removes a supplier's bank. `supplier.created` / `supplier.updated` now mask the phone too (it was whole). Corporate accounts have no bank number.
- **Not changed:** guest emails are still found by any part (the task was phones); the printed registration card, statements and payroll files keep what they need.
---

## Priority 1: money and data integrity

### D1 · Payments · High: switching currency keeps the naira number as dollars
- **What happens:** in Take deposit / Take payment, switching method from Cash ₦ to Cash US$ keeps the amount field value: ₦140,000 becomes $140,000 (≈ ₦226,800,000). The button stays enabled and nothing warns about overpayment.
- **Reproduce:** Reservation › Take deposit › Cash US$.
- **Done when:** changing currency converts the balance at the day's CBN rate ($86.42 for ₦140,000 at ₦1,620/$) or clears the field. An amount far above the balance is blocked or warned. Same for Cash £.

### D2 · Payments · Medium: tendered below amount accepted
- **What happens:** Cash ₦ with Amount ₦140,000 and Tendered ₦100,000 saves with no error.
- **Done when:** Tendered must be ≥ Amount when it is filled in. An inline error appears on Tendered.

### D3 · Payments · Medium: cash above the balance accepted silently
- **What happens:** Amount ₦200,000 on a ₦140,000 balance is accepted and shows "Balance after −₦60,000".
- **Reproduce:** Departures › Check out › Take payment.
- **Done when:** a warning or confirmation appears, or the excess is treated as change. A credit is never created by accident.

### D55 · Folio · Medium: Void offered on a Paystack-confirmed payment
- **What happens:** a payment marked "Confirmed by Paystack" shows a plain Void.
- **Reproduce:** Bisi Lawal's folio (VI-2612-0977).
- **Done when:** confirmed electronic payments offer Refund (or a reversal tied to the provider), not Void.

### D44 · City ledger · Medium: payment allocated to the wrong invoice
- **What happens:** the bank line "ACME ENERGY LTD PYT KHL-000118" defaults its allocation to the oldest opening balance instead of invoice KHL-000118, which it names.
- **Reproduce:** Corporate › Acme Energy Ltd › Receive payment.
- **Done when:** if the bank narration contains an open invoice number, the default allocation goes to that invoice. Otherwise it goes to the oldest.

### D43 · Finance · Medium: no duplicate supplier invoice warning
- **What happens:** a new bill from Bariga Fresh Fish Ltd with invoice number INV-2041, which already exists, reaches the approver step with no warning. It wasn't submitted, so confirm the final check too.
- **Done when:** a warning appears as soon as the same supplier and invoice number are entered, and submission is blocked or needs a reason.

### D42 · Finance · Medium: bill approval message and self-approval rule are inconsistent
- **What happens:** the New bill form tells the Owner "You can't approve bills. A GM, finance or the owner approves it." Settings › Permissions gives the Owner unlimited bill approval. Purchase orders self-approve (PO-VI-0002 "Approved by Adaeze Okafor"), and so do requisitions (D35).
- **Done when:** one rule applies to bills, purchase orders and requisitions (recommended: nobody approves their own request), and the message says exactly that ("You raised this bill, so someone else approves it").

### D35 · Stores · Medium: absurd requisition auto-approved
- **What happens:** a requisition for 99,999 crates of eggs is approved immediately, with no stock check, and the requester approves it.
- **Done when:** stock on hand shows on the line, implausible quantities warn, and self-raised requests route to another approver (see D42).

### D34 · Payroll · Medium: service charge shared on incomplete attendance
- **What happens:** the December draft shares all ₦16,121,797.12 of service charge on attendance showing 1 day worked per person. A front desk agent gets ₦1,343,483.11 for one day. The roster shows about five shifts a week for the same staff.
- **Done when:** Prepare/Recalculate warns when attendance covers far fewer days than the roster (or than days elapsed) before sharing service charge.

### D40 · Rates · Medium: Undo on a rate change doesn't revert
- **What happens:** Rate calendar › change Standard Queen Best available on 27 Dec › toast › Undo. The new price stays, also after reload. Reproduced twice.
- **Done when:** Undo restores the previous price, the derived plans (B&B, Non-refundable) follow, and a channel push is queued for the reverted value.

### D4 · Reservation · Medium: Paid figure stale after a deposit
- **What happens:** after Take deposit succeeds, the header still shows "Paid ₦0.00 · ₦280,000.00 left to pay" until a reload.
- **Done when:** the reservation header, deposit card and folio update right after a payment (invalidate the reservation and folio queries).

### D5 · Reservation · Medium: free-cancellation deadline in the past
- **What happens:** for a same-day arrival (23–24 Dec), rate plans say "free cancellation until 21 Dec 14:00".
- **Done when:** if the deadline has passed, the plan says cancellation is not free and shows the penalty.

### D10 · POS · Medium: bill doesn't show tax lines
- **What happens:** the POS bill shows only a total that "includes taxes and service charge". Settings › Taxes says every bill shows service charge, VAT and consumption tax as separate lines.
- **Done when:** the bill dialog (and printed bill) list service charge 10%, VAT 7.5% and Lagos consumption tax 5% as "includes" lines, computed on net like elsewhere in the app.

### D53 · Check-in · Medium: expired passport accepted
- **What happens:** a passport expiry of 01/01/2026 is accepted for a foreign guest with no warning.
- **Reproduce:** Check in Amara Diallo.
- **Done when:** an expiry before the arrival date blocks Continue, or needs a manager reason.

---

## Priority 2: figures that disagree between screens

### D6 · Night audit · Medium
- **What happens:** "25 arrivals not checked in" while Home and Front desk show 24 to come (30 arrivals, 6 checked in), even after reload.
- **Done when:** the night audit uses the same arrivals selector as Front desk.

### D7 · Housekeeping · Medium
- **What happens:** the header and "Arrival today" chip say 17. Front desk shows 30 arrivals, 21 still arriving.
- **Done when:** the definitions match, or the label says what is counted (e.g. "17 arrivals into rooms still to clean").

### D8 · Maintenance · Medium
- **What happens:** "0 rooms out of order". Front desk, Tape chart and Housekeeping show 1.
- **Done when:** the same source is used everywhere.

### D14 · Finance vs Analytics · Medium
- **What happens:** Finance overview says "Nothing in the books for 1–22 Nov to compare". Analytics compares December with November (+₦178.7m).
- **Done when:** both use the same data, or Finance explains the difference (e.g. "Books start 1 Dec").

### D49 · Housekeeping · Low
- **What happens:** Inspections shows 0 while Housekeeping shows 3 clean, not inspected (including room 309, marked clean from the board).
- **Done when:** "Mark clean" from the board queues the room for inspection, as attendant Done does.

### D47 · Guests · Low
- **What happens:** the profile counts future bookings in "7 stays". "Guest since 23 Dec 2026" though stays start 13 Dec. The list's "Last stay" shows future dates (23–24 Mar 2027).
- **Done when:** stays and last stay count past stays only, and "since" uses the earliest stay or creation date.

### D56 · POS · Low
- **What happens:** split by seat, then merge back, turns 3 covers into 4.
- **Done when:** covers move with the split and recombine on merge.

---

## Priority 3: privacy (NDPA)

### D45 · Medium: phones masked in some places, not others
- **What happens:** guest lists mask phones (+234 813 ••• 0119). Reservation pages show them in full (e.g. +234 803 333 4455) with no Show step and no access log. The travel-agent list is also unmasked.
- **Done when:** guest phones are masked everywhere, and the reveal is a click that is logged.

### D54 · Medium: employee bank details unmasked
- **What happens:** employee pages show the full bank account number (e.g. Zenith 9900010154) and phone.
- **Done when:** the account number is masked to the last 4 digits, the reveal is permission-gated and logged.

### D15 · Low: deposit missing from the reservation audit trail
- **What happens:** the Take deposit dialog says "Saved to the audit trail", but the reservation's audit trail has no payment entry. It only appears in the folio trail.
- **Done when:** the reservation trail includes payments, refunds and voids on its folios.

---

## Priority 4: validation and feedback

| ID | Where | What happens | Done when |
| --- | --- | --- | --- |
| D12 | Check-in, walk-in: Home address | "1 Test Street" and "2 Test Street" are rejected with "Enter the guest's home address" although filled; "12 Allen Avenue" passes. | Accept real addresses. If there's a rule (e.g. blocks the word "test"), the message states it. |
| D16 | New reservation: past arrival | The message reads "Pick a date from the business date on". The date is missing. | "Pick a date from 23 Dec 2026 on". |
| D18 | Payment: short RRN | The error and red border sit on Amount, not RRN. | The error goes on the RRN field. |
| D19 | New reservation: guest step | Phone and email errors show only in the top banner, the fields aren't marked, and errors appear one at a time. | All errors inline at once (the guest Edit dialog already does this). |
| D23 | Folio: Post charge | The tax preview never appears ("Type the price to see what it includes" stays). A negative price gives no message and nothing happens. | The preview shows net and tax lines. A negative or zero price gets an inline error. |
| D25 | Check-in steps | Errors show as soon as a step opens. The footer ID-photo error stays after "Skip for now". | Errors appear after Continue and clear when fixed. |
| D36 | Stores: new PO | Quantity −2 or a price with 3 decimals clears the old errors, shows no new one, and Submit does nothing. | Inline errors for negative quantity and more than 2 decimals. |
| D38 | Stores: receive PO | The missing delivery-note photo isn't flagged with the other errors. | All missing items flagged at once. |
| D39 | Stores: transfer | 100,000 bags go straight to the PIN prompt with no stock check. | Check stock before asking for the PIN. |
| D51 | Settings: FX market rate | ₦99,999/$ (official ₦1,620) reaches the reason step with no warning. | Warn when far from the official rate (e.g. ±20%). |
| D52 | Group booking | "A group has up to 50 rooms" is below the fold, with no scroll or focus. | Scroll to and focus the first error. |
| D24 | Walk-in: rate | Best available is pre-selected though it breaks the 2-night festive minimum, then a reason is demanded, and the Rate step shows Done. | Pre-select a valid plan if one exists. Show Rate as incomplete until the reason is given. |
| D17 / D57 | Payments, Folio B | The Take deposit subtitle says "settled" with ₦0 paid, and the footer shows "Balance after −₦140,000.00". A new empty Folio B shows "Settled". | Show "Deposit due" and the remaining stay balance. An empty folio shows ₦0.00 or "Nothing posted". |
| D29 | Cancelled reservation | Deposit shows "No longer due" with no mention of the ₦140,000 credit waiting in Deposits held. | Show the credit and link to Deposits held. |

---

## Priority 5: stale UI after actions

### D46 · Low
- **What happens:**
  - After Extend (Akin Olaniyan → 24 Dec), he stays in Departures as "Leaves today".
  - After a room move (Grace Eboh 303 → 314), Activity doesn't show the move.
  - Both appear only after leaving and returning to the page.
- **Done when:** the affected queries are invalidated on success. Same fix pattern as D4.

### D13 · Medium: toasts never close and cover buttons
- **What happens:** some toasts never close ("Saved on this phone · sends when you're back online" stayed over a minute after the sync finished), and they stack over Save and Cancel at the bottom right, so clicks land on the toast.
- **Done when:** toasts time out (except ones with a pending action), the offline toast clears on sync, and toasts never cover a form's primary actions (offset them, or place them top-right on pages with a sticky footer).

### D28 · Low: offline messages
- **What happens:**
  - On desktop, the toast says "Saved on this phone".
  - Two offline banners show different times (13:34 and 13:36).
  - A fault created offline isn't shown on the board while queued.
- **Done when:** the wording is device-neutral, there's one banner, and a "pending" card appears on the board.

---

## Priority 6: layout and UI

| ID | Where | Issue | Done when |
| --- | --- | --- | --- |
| D11 | Front desk: Arrivals | At a 1348px window the table overflows and the Check in column is cut off until you scroll sideways. It fits when filtered to one row. | Fits at 1280px+: tighten the columns or pin the action column. |
| D30 | Leakage | The Revenue card clips ₦17,913,563.91 at a 1314px window. | The figure fits (smaller type or wrap). |
| D33 | Home, Guests | The greeting heading crowds the date and role lines. /guests/merge has no h1. | Normal line height; add a page heading. |
| D21 | Room & rate | The Excl./Incl. taxes toggle doesn't change the collapsed room types' "from … incl. taxes". | All prices follow the toggle. |
| D20 | Review & book | The Price and Incl. taxes columns show the same figures. | Price excludes taxes, or drop the column. |
| D22 | Modify / Extend dialog | Nightly prices include tax, then a separate tax line (e.g. ₦96,428.58) looks additive. | Label it "of which taxes" or show the nights net. |
| D26 | New reservation | Opens with focus on "Discard draft", so Enter discards. | Initial focus on Arrival. |
| D59 | Front desk | The J/K selected-row highlight is very faint. | A clear selected style that meets contrast. |
| D60 | Corporate account search | Enter doesn't pick the only match; you need Down then Enter. | Enter picks the top match. |
| D31 | Shortcuts | Modify is M on the reservation page and E on the tape chart popover. | One shortcut. |
| D9 | POS tables | "Waiting over 25 min 0" while tables 7, 8, 14 and 3 have been seated 120+ minutes; none are amber. | Tables over the threshold turn amber and count. |
| D37 | Requisition detail | No Issue action and no reason; only /issue says someone else must issue it. | Show "Raised by you, so someone else issues it" on the detail page. |
| D48 | Merge guests | Email defaults to None (drops the email). With identical names, the two "Profile to keep" buttons look the same. Nationality shows "GH". | Default to the non-empty value, tell the profiles apart (e.g. by last stay or ID), show the full nationality. |
| D50 | Guest inbox | A 4-hour-old guest question shows "Assistant is answering" with no reply. | Reply, or hand to staff after a timeout, and clear the status. |
| D32 / D58 | Copy | "lagos consumption tax" is lowercase. "You don't have access to the p l report" should say P&L. The split list reads "Seat 1 · Seat 1". The booking site says "Prices include VAT and taxes" but omits service charge. | Fix the wording. |

Other UI notes from the test (no ID):
- **Sidebar:** the bottom fade hides the active item near the bottom (Finance looks disabled at 1348×896).
- **Check-in registration:** dropdowns are about 42px tall and text fields about 34px on the same row. Use one control height.
- **Folio postings:** the payment row's checkbox sits further right than the charge row's.

---

## Priority 7: steps to cut (UX improvements)

1. **Check-in payment:**
   - Step 1 warns "not covered" but offers only "Pay later and check in". Payment waits until step 3, and after paying in full you click Check in again.
   - Offer Take payment where the warning shows, and make the final button "Take ₦X and check in".
2. **Deposit without an open shift:** Take deposit sends you to Open cashier shift, then leaves you on the Cash page. Return to the deposit dialog once the shift is open.
3. **POS:**
   - A tap on an occupied table opens a side preview, then Open order, then Bill.
   - Let a tap open the order directly, and keep the preview on hover or long-press.
4. **Split payment:** the second method's amount starts blank. Prefill it with the remaining balance.
5. **Late check-out charge:** no default price. Prefill it from a late check-out policy (e.g. half day's rate).
6. **Errors:** all forms should show every error at once and scroll to the first (see Priority 4).

---

## Retest checklist after fixes

- Book, take a deposit, modify, assign a room, cancel and refund. Check the header, audit trail, folio and Deposits held all agree.
- Check-in for a Nigerian guest (NIN) and a foreign guest (passport, ECOWAS rule, expired-passport block).
- Check-out with a split payment (cash + POS with RRN), overpayment and short tendered cash.
- Night audit checks: the counts match Front desk and Housekeeping.
- POS: open, send, split, merge. Covers and tax lines on the bill.
- Rate calendar change, Undo and channel push.
- Stores: PO with bad values, requisition with an absurd quantity, transfer stock check.
- Payroll draft warning on incomplete attendance.
- Privacy: phones and bank numbers masked everywhere, reveals logged.
- Layout at 1280, 1366 and 1440 widths and a 390px phone, light and dark.
