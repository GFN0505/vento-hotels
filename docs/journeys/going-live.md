# Going live

## Who, goal, device, stage
- **Who:** Mrs Adaeze Okafor (owner) sets up the group and handles money imports. Tunde Bello (GM, Kora Victoria Island) runs the rest. A Vento onboarding specialist helps through time-limited support access. Chiamaka Eze and Ibrahim Musa run the parallel day and the first audit.
- **Goal:** move Kora Victoria Island off Excel and its old PMS in one week, with every room, guest, corporate balance and future booking (with its deposit) in Vento, and nothing double-booked or double-counted.
- **Device:** Mrs Okafor's laptop and phone; Tunde's laptop; then the hotel's front desk PCs, POS tablets and housekeeping phones.
- **Stage:** 1 (data import is in stage 1; past figures, step 13b, are Stage 6 brick 1b). Corporate accounts and city ledger opening balances are Stage 1 (brick 12 keeps them; brick 17 imports them); ledger opening balances belong to stage 5, POS devices to stage 3 (see Open questions). Support access (step 2) is the Stage 6 support console; until then a Vento specialist helps as an invited member (owner, 1 Dec 2026). Kora Abuja and the other properties are not part of this walkthrough.
- **Screens:** 19 onboarding, 24 sign in and accept invite, 25 settings (property, entities, members, devices), 26 permissions and limits, 27 taxes and payments setup, 33 rooms and rate plans, 23 data import, 41 merge duplicate guests, 22 shared device sign-in, 46 account and support access, 35 report viewer, 15 night audit, 28 audit log.

**Setting:** Thursday 12 Nov to Monday 23 Nov 2026. Go-live is the night audit that closes business date 16 Nov 2026.

## The walkthrough

1. **Thu 12 Nov, 10:00 · Create the group.**
   - *Does:* Mrs Okafor signs up, sets up 2FA, and follows onboarding (#19), which asks only for names and the state: organization "Kora Hotels Group" → company "Kora Hospitality Ltd" → hotel "Kora Victoria Island", Lagos.
   - *Sees:* a setup checklist on Home: **Complete hotel and company details** ("Address, RC number, TIN and VAT, for invoices and the guest register"), **Set up rooms** ("Room types and rooms, so you can sell them"), **Set rates** ("Prices for each room type, so you can take bookings"), **Set up taxes and payments** ("VAT, consumption tax, service charge and where guests pay"), staff, devices, imports, go-live date.
   - *Behind the scenes:* one transaction creates organization, company and hotel (time zone Africa/Lagos, owned by Kora Hospitality Ltd); she becomes `owner`. Audit events for each. Taxes and payments are set up in step 4a.

1b. **10:10 · Complete the hotel and company.**
   - *Does:* she clicks **Complete** on the checklist. Kora Victoria Island is her only hotel, so **Settings › Hotels** (#25) opens its settings with "Add Kora Victoria Island's address. Registration cards, invoices and guest messages use it." She types Plot 1412 Ahmadu Bello Way and Victoria Island, picks Lagos then Eti-Osa, and clicks **Save changes**. She clicks **Upload** under the logo and picks `kora-logo.png`. Under Owning company it says "Kora Hospitality Ltd · RC number and TIN missing"; **Edit company** opens a side sheet where she types RC 1184402 and TIN 21847390-0001, sets VAT registered to Yes and clicks **Save company**.
   - *Sees:* "Kora Victoria Island saved", "Logo saved", "Kora Hospitality Ltd saved". The checklist step ticks.
   - *Behind the scenes:* each save sends the version it started from, so it never overwrites someone else's. The logo goes straight to object storage through a 5-minute signed link and the API checks the real file before using it. Audit events `property.changed`, `property.logo_changed` and `entity.changed`. The hotel isn't live yet, so nothing reaches the owner's daily report.

1a. *Behind the scenes:* the Vento team switches on the modules Kora has bought (front desk first for the pilot) with `pnpm features on`, recorded in Kora's audit log. Mrs Okafor never sees a switch: modules that are off simply aren't in Vento.
2. **10:20 · Invite Tunde and grant support access.**
   - *Does:* Settings → Members → invites Tunde Bello as `general_manager`, limited to Kora Victoria Island. Then Account and support (#46) → "Give Vento support access" for 7 days.
   - *Sees:* "Support can view and help set up this account until 19 Nov 2026, 10:21. Revoke anytime."
   - *Behind the scenes:* consent recorded with who, scope and expiry; every support action is an audit event naming the specialist. The `general_manager` role includes **Set up room types and rooms** (`rooms.setup`), so Tunde can do step 3 without being able to invite or change staff (that stays with `setup.manage`).

3. **Fri 13 Nov, 09:30 · Rooms, floor by floor.**
   - *Does:* Tunde, with the specialist on a call, clicks **Set up** beside **Set up rooms** on Home. Rooms (#33, under Rates & channels) is empty, so the page is the builder (#19 layout): "Describe the pattern once; Vento numbers every room." Under **Room types** he types four lines, each with name, bed and max guests: Standard Queen (Queen, 2), Deluxe King (King, 2), Executive King (King, 2), Junior Suite (King, sofa bed, 3). Vento suggests the codes `STQ`, `DLK`, `EXK` and `JNS`; he changes the last to `JRS`, the code the old PMS uses. Under **Rooms** he adds one line per block, "room type · floors · numbers on each floor":
     - Standard Queen · 3 to 3 · 01 to 14
     - Deluxe King · 4 to 4 · 01 to 14
     - Executive King · 5 to 6 · 01 to 14
     - Standard Queen · 7 to 7 · 01 to 14
     - Standard Queen · 8 to 8 · 01 to 08
     - Deluxe King · 8 to 8 · 09 to 14
     - Deluxe King · 9 to 10 · 01 to 14
     - Junior Suite · 11 to 11 · 01 to 08
   - *Sees:* the **Preview** fills in as he types, floor by floor, one chip per room coloured by its type, with "Standard Queen 36 · Deluxe King 48 · Executive King 28 · Junior Suite 8". He first typed the second floor-8 line as 08 to 14; room 808 was flagged in the preview and the bar read "1 room in two lines. Change one of them.", with **Create** disabled until he fixed it. Then the bar reads "120 rooms on 9 floors". He clicks **Create 120 rooms**. Toast: "120 rooms created at Kora Victoria Island." The page becomes "Rooms · Setting up · Kora Victoria Island · 120 rooms · 4 types" with the room types table and the rooms table. Main path: 2 clicks after typing.
   - *Behind the scenes:* the four room types are saved first, then all 120 rooms in one transaction: all or none. Room numbers are unique in the hotel by a database constraint, archived rooms included. New rooms start `vacant` + `dirty`. Each type's room count comes from its rooms, never typed. Audit events `room_type.created` (4) and `room.created` (120, sharing one batch id, so the audit log shows "120 rooms created" as one line), all marked as before go-live.

3a. **10:00 · Room details.**
   - *Does:* in the rooms table he clicks **Edit** on 407: ticks **Accessible**, adds the feature "Roll-in shower", **Save room**. He ticks **Accessible** on 307, 507 and 901 too, and adds the features the old PMS kept in a notes column: 401 City view with **Connecting room** 402; 406 City view; 412 Near lift; 502 Quiet side (the "quiet room" Acme's travel desk always asks for); 1102 Ocean view and Bathtub. Then **Edit** on each room type: sizes 24, 32, 40 and 58 m², 1 child allowed in Deluxe King, Executive King and Junior Suite, and the amenities (AC, Wi-Fi, smart TV, work desk, kettle, safe, minibar, and so on).
   - *Sees:* "Room 407 saved", "Deluxe King saved". 402 shows "connecting 401" without being touched. No reason is asked: the hotel isn't live yet.
   - *Behind the scenes:* `room.changed` and `room_type.changed` with before and after. The connection is stored once and shown on both rooms.

3b. **10:20 · Mark the rooms inspected.**
   - *Sees:* an amber banner above the tables: "All 120 rooms are dirty until someone checks them. Mark them inspected if they're ready."
   - *Does:* the hotel is trading and Grace's team keeps the rooms ready, so Tunde clicks **Mark 120 inspected** (1 click). Toast: "120 rooms marked inspected · Undo".
   - *Behind the scenes:* one `room.status_changed` per room, `dirty` → `inspected`, reason "Set up". The banner shows only while every room is dirty and none has had a stay; from then on room status belongs to the front desk and housekeeping. Before go-live, nothing in rooms setup raises an exception. After go-live (17 Nov), removing a room, restoring one or changing its type asks for a reason ("Recorded with your name.") and appears in the owner's daily report as "Room count changed".

4. **10:15 · Rate plans (by hand).**
   - *Does:* **Set rates** on the checklist opens the first-rate table: Tunde types the four weekday prices (₦120,000 / ₦150,000 / ₦210,000 / ₦320,000), leaves Fri and Sat as 'same', keeps 'Also create a Bed & breakfast plan at +₦18,000' and clicks **Create Best available**. He adds Non-refundable (Best available − 10%, non-refundable, full stay at booking), fills Best available's cancellation and deposit, and enters the Festive season in the Rate calendar. Acme's two contract plans are created as Corporate accounts only.
   - *Sees:* derived plans marked with a link icon; changing Best available moves Bed & breakfast and Non-refundable.
   - *Behind the scenes:* audit events `rate_plan.created` and `rates.dates_changed`; nothing reaches the owner's report before go-live.

4a. **Fri 13 Nov, 11:30 · Taxes and payments.**
   - *Does:* Kunle Ade (finance) clicks **Set up taxes and payments** on the checklist, then **Set up for Lagos**. He checks VAT, Lagos consumption tax and the 10% service charge against the current law and marks each verified with its source. On Payments he ticks USD and GBP for cash, adds Zenith Bank ••••4471 as the guest transfer account and the three Moniepoint and OPay terminals.
   - *Sees:* 'How a bill adds up': ₦150,000.00 + ₦15,000.00 + ₦11,250.00 + ₦7,500.00 = ₦183,750.00 (illustrative rates, To verify until he records the source).
   - *Behind the scenes:* `taxes.set_up`, `tax_rate.verified`, `bank_account.created`, `pos_terminal.created`; nothing reaches the owner's report before go-live.

5. **11:00 · Guests, with duplicates.**
   - *Does:* in **Settings › Data import** (#23) he chooses **Guests**, downloads **Template (.xlsx)**, pastes 3,412 rows from the old PMS's export into it and uploads it.
   - *Sees:* Rows read 3,412 · Ready 3,344 · Already in Vento 41 · Problems 27 ("Row 806 · Phone · 0803 12: Enter a phone number like 0803 456 4567", "Row 1,214 · Phone: Enter a phone or an email"). Under **Already in Vento or to check**: "Row 212: Same person as row 88 (same phone)" for "D. Mensah" next to "Daniel Mensah", and "Check: same name as Musa Bello, already in Vento" for a name-only match. **Skip rows with problems** is on; **Download problems** gives the 27 rows with an `errors` column. **Import 3,344 guests**.
   - *Behind the scenes:* duplicates are matched on phone or email and never merged or changed: the profile already there is the guest. Name-only matches are created and listed to check; merging two profiles is #41 on the guest list (Stage 4). Guest profiles have no ID numbers: IDs are taken at check-in. The uploaded file and the rows' names and contacts are purged after the undo window (NDPA).

6. **12:00 · Corporate accounts.**
   - *Does:* Kunle (finance: credit limits are his) imports 18 corporate accounts, including Acme Energy Ltd: TIN 10293847-0001, RC 845512, billing address and accounts contact, Pays for room nights, credit limit ₦15,000,000.00, 30-day terms. Then, on Acme's account page, **Add a rate** links its plans at Kora Victoria Island: Acme Energy (Executive King ₦180,000.00 room only) and Acme Energy B&B (Deluxe King ₦130,000.00 including breakfast), all-in.
   - *Sees:* Acme becomes **CL-0001** (account numbers are given in order and never reused); a row asking for credit without a TIN is a problem ("Row 9 · TIN: A credit limit needs the TIN"). Had Tunde imported the file, every row with a credit limit would say "Credit limits and terms need the right to set credit."
   - *Behind the scenes:* each row goes through brick 12's code in its own savepoint (`createAccountInTx`, then `setCreditInTx` for the limit and terms with the reason "Imported from the old system"), with the same checks as the screens. Plan links aren't imported (spec, Out of scope). Before go-live no exception is raised.
   - *Does, before go-live:* in **Settings › Companies** Kunle sets Kora Hospitality Ltd's **Invoice numbers**: prefix KHL, first number 118, continuing the old system ("Next invoice: KHL-000118"). It is fixed once the first invoice is issued.

7. **14:00 · City ledger opening balances (owner only).**
   - *Does:* Mrs Okafor uploads 31 unpaid invoices for Kora Hospitality Ltd from the old system, as of 16 Nov.
   - *Sees:* 31 ready, each with company and account number, the hotel it's owed at, old invoice, date and amount. A row with no hotel is a problem ("Row 12 · Hotel: Enter the hotel it's owed at"), and so is Kora Abuja, which belongs to another company ("Kora Abuja belongs to Kora Hotels Abuja Ltd, not Kora Hospitality Ltd. Import it from Kora Abuja."). She fixes the file; the result reads "Total outstanding ₦29,610,000.00", Acme 2 invoices, ₦14,400,000.00.
   - *Behind the scenes:* each row (account number, company, **hotel**, old invoice number, date, **amount still outstanding**, never the invoice total) goes through `cityLedger.addOpeningBalance`: an invoice of kind opening at that hotel with the old number ("VI/2610/0214") and its original date, so ageing is right from day one; no number from Vento's sequence, no tax lines (they were taxed on the old system's invoices). The hotel is required (owner, 15 Dec 2026) so each hotel's Owed to us adds up to All hotels. Each is dated that hotel's business date when imported: imported before the go-live date, the first night audit's close brings it forward; imported on the go-live business date (or later), it is that day's movement in the city ledger line of the close. Before the trial balance (step 13) it posts nothing; one brought in after it posts once, Dr city ledger, Cr opening balance equity. Each carries the import job id so its undo can remove them while nothing depends on them. (The demo seed adds Acme's two at Kora Victoria Island through the same service, as set up by Kunle.)

8. **16:40 · Undo a bad import.**
   - *Does:* she looks at Acme and knows they owe about ₦6M, not ₦14.4M. The old export had "invoice total" next to "outstanding" and the file used the wrong one. She opens the job → "Undo", reason "Used invoice totals instead of outstanding amounts".
   - *Sees:* the result's **Undo · 21 h 25 min left**. The dialog: Removed 31 · Kept 0 · Opening balances voided ₦29,610,000.00. After confirming: "Import undone. 31 opening balances removed." She re-uploads the corrected file: Acme ₦3,720,000.00 (12 Oct 2026) and ₦2,160,000.00 (2 Nov 2026), total ₦5,880,000.00.
   - *Behind the scenes:* undo runs in one transaction and voids the invoices; nothing is deleted. The corrected file imports because the voided invoices no longer count as already in Vento. Audit events `data_import.undone` and `data_import.applied` with her name and reason.

9. **Sat 14 Nov · Future reservations with deposits.**
   - *Does:* Tunde imports 418 future reservations (arrivals 16 Nov 2026 to 28 Feb 2027) with deposits, including Mr Mensah's Acme booking for 25–28 Nov.
   - *Sees:* in the preview, 1 problem: "Row 147 · Room type code · JRS: Junior Suite is full on 4 Dec 2026 (8 of 8)". He skips it: 417 reservations created; Deposits brought forward ₦24,780,000.00 · 188 reservations; **Open tape chart** shows them, no rooms assigned yet.
   - *Behind the scenes:* each row goes through the booking service (`bookInTx`, source Imported, the old reference kept) with the inventory lock per room type and date; the overbooking limit is 0, so the old PMS's double booking is refused, never moved to another type. A night sold at the desk between the preview and Import makes that row "Not imported", never an overbooking. Deposits are payments of method Brought forward on Folio A: no cashier shift, never matched, on the business date (14 Nov), with the old system's date, method and reference; Deposits held lists them as "Brought forward". No ARI push: the channel manager comes in Stage 4.
   - *Does:* Tunde calls the guest on row 147, who accepts an Executive King for 4–6 Dec. He changes the room type in the file and re-uploads; the other 417 rows show "Already imported as VI-2611-…" and only row 147 is imported.

10. **Sat 14 Nov, 15:00 · Devices.**
    - *Does:* at the hotel, Tunde registers each device in Settings → Devices (#25): front desk PC 1 and PC 2, Calabash POS tablet, Pool bar tablet, room service tablet, housekeeping phones 1–3.
    - *Sees:* each device listed with its name, property Kora Victoria Island, shared or personal, last seen.
    - *Behind the scenes:* devices bound to Kora Victoria Island and revocable. Each caches the PIN hashes of members allowed at the property.

11. **15:30 · Staff and PINs.**
    - *Does:* invites Chiamaka and Ibrahim (`front_desk`), Grace (`housekeeping_supervisor`), Blessing (`room_attendant`), Femi (`fnb_manager`), Halima (`cashier`), Emeka (`waiter`), all limited to Kora Victoria Island. Each opens the invite email, sets a name and password in one step, and lands on Kora Victoria Island, then sets a 4-digit staff PIN from the account menu. From then on they tap their name on the shared devices and enter their PIN.
    - *Sees:* in Permissions and limits (#26) he reads the defaults (front desk discount ≤ 10%, refund ≤ ₦100,000 for GM, and so on) and leaves them as they are. Only the owner can change them.

12. **Mon 16 Nov · Parallel run.**
    - *Does:* Chiamaka and the evening agent do every check-in, payment and check-out in both systems. Before the day starts, Tunde runs a top-up import of bookings taken since Saturday; existing source references are skipped.
    - *Sees:* at 22:00 Tunde opens the comparison: in-house 74 vs 75, room revenue and deposits held. The difference is a 15:10 walk-in entered only in the old PMS. Chiamaka enters it in Vento; the numbers match.
    - *Day 0 (brick 11b):* Kunle connects each company's Paystack on Settings › Payments (the live secret key, Paystack pays into Zenith ••••4471, the guest pays the fee), pastes the webhook URL in Paystack › Settings › API keys & webhooks and leaves "Pass fees to customers" off; Mrs Okafor gets the "Paystack account was changed" email at once. The legal checks (surcharging, tax on the fee, NDPA processor list) are done before the first live payment.
    - *Behind the scenes:* business date 16 Nov is Vento's first business date because, until go-live, the hotel's business date follows its calendar, moving at 06:00 each morning (decision 0036); no audits run during setup and the top bar is never amber. Tunde enters the day's CBN rates each morning on Settings › FX rates (a ⌘K entry comes with the command palette brick).

13. **Tue 17 Nov, 01:00 · Go-live at night audit.**
    - *Does:* Ibrahim runs the old PMS's last night audit, then Vento's first (#15) for 16 Nov.
    - *Sees:* "This is Kora Victoria Island's first night audit. Closing 16 Nov makes the hotel live: from then on, setup changes need a reason and reach the owner's report." The checks (the first audit also refuses while any tax rate in force is To verify), room and tax charges for 75 rooms, then "Night audit complete for 16 Nov 2026!" and "Business date is now 17 Nov 2026". Tunde sets the old PMS to read-only.
    - *Behind the scenes:* the first audit closes 16 Nov like any other night and sets the hotel's `live_since` to 16 Nov; from now on only night audit moves the date. Opening balances imported by brick 17 (city ledger, deposits held) are as of the start of 16 Nov, the old system's last close, and are the brought forward of 16 Nov's day close. Ledger opening balances for Kora Hospitality Ltd are loaded the same day (step 13a, built in Stage 5 brick 1). The first owner's daily report goes out at the usual time (brick 16).

13a. **Tue 17 Nov, 10:00 · Ledger opening balances (Kunle, Stage 5 brick 1).**
    - *Before it (Stage 5 brick 6):* Adaeze brings each hotel's open bills in with **Settings › Data import › Suppliers** (Kora Victoria Island: Lagos Linen Services LLS-1187 ₦1,850,000.00 and Coolpoint Air Conditioning CP-0934 ₦2,400,000.00; Kora Ikeja GRA: Ikeja Fresh Produce IFP-5521 ₦1,650,000.00 and Lagos Linen Services LLS-1192 ₦1,550,000.00). They come in approved, marked Opening balance, with no journal: they are the detail behind the trial balance's accounts payable.
    - *Does:* Kunle exports the old system's trial balance for Kora Hospitality Ltd at 16 Nov and opens **Settings › Data import › Ledger opening balances** with Kora Victoria Island selected (the import is for the hotel's company), **Balances as of** 16 Nov 2026, and uploads it (account number, debit, credit).
    - *Sees:* the preview lists each account with its debit or credit and totals Debits = Credits. A first try is refused on row 1: "City ledger control is ₦6,000,000.00 but the company's city ledger opening balances are ₦5,880,000.00: ₦120,000.00 apart." He fixes the old system's figure; had the trial balance's accounts payable not been the ₦7,450,000.00 of open bills, it would be refused the same way ("Accounts payable is ₦… but the company's open bills in Vento come to ₦7,450,000.00: … apart."). He imports; one journal **JE-KHL-26-11-0001**, "Opening balances at 16 Nov 2026", shows under **Finance › Accounting › Journals** as Opening, Posted.
    - *Behind the scenes:* refused unless it balances, every account is in the company's chart and active, the company has no other opening journal and 16 Nov's month is open; the city ledger control must equal the company's city ledger opening balances (step 7), Guest deposits the deposits brought forward by 16 Nov (step 9), accounts payable the open bills not yet in the ledger (above), and each stock account at least the opening stock already in the stores (Victoria Island's stores are set up later and fill in 1310 and 1320 up to what they hold). Nothing is counted twice: the open bills, the opening invoices and opening stock post no journal of their own, so Bills, What we owe and accounts payable 2010, and Corporate accounts › Owes and the city ledger 1220, agree from the first day. A bill or a company's opening invoice found after this posts on its own against opening balance equity, and its undo takes it out again. Problems can't be skipped: the whole file posts or nothing does. Undo within 24 hours posts a reversing journal. Audit `ledger_opening.imported`. October, closed on the old system, is then locked under **Months**.

13b. **Tue 17 Nov, 11:30 · Past figures (Mrs Okafor, Stage 6 brick 1b).**
    - *Does:* with Analytics on, Mrs Okafor exports the old PMS's daily manager's report for Kora Victoria Island from 1 Jan 2025 to 15 Nov 2026 into the **Past figures** template from **Settings › Data import** (Date, Rooms available, Rooms occupied, Room revenue, Food and drink revenue, Other revenue, net) and uploads it.
    - *Sees:* "Rows read 685 · Ready 684 · Problems 1": "Row 686 · Date · 16/11/2026: Past figures are for dates before 16 Nov 2026, when Kora Victoria Island went live" (the old PMS's last day is Vento's first close). The preview reads "1 Jan 2025 · 81 of 120 · ₦9,720,000.00 · …". She imports 684 days; the result reads "Days added 684 · 1 Jan 2025 – 15 Nov 2026 · Revenue, net ₦…". On **Analytics**, **Year to date** now reads against 2025 instead of "No figures for 1 Jan–16 Nov 2025", Revenue by department shows Rooms, Food and drink and Other, and under Revenue by channel "Channels from go-live, 16 Nov 2026."
    - *Behind the scenes:* one `past_figures` row per day with the job id; a second file with a date already imported leaves that day as it is ("already has past figures"), so a mistake is fixed by undoing the import (24 hours, with a reason) and importing again. Audit `data_import.uploaded` and `data_import.applied` with counts only. Analytics reads a past day as a close without channels or on the books.

14. **Tue 17 – Mon 23 Nov · First-week check-ins.**
    - *Does:* Tunde and the specialist talk for 15 minutes each morning.
    - Day 1: 14 transfers waiting in the matching queue; they import the first Zenith statement together, see 11 matched automatically and accept the other 3.
    - Day 2: Chiamaka didn't know where to post laundry; ⌘K "Post charge" answers it.
    - Day 3 (Thu 19 Nov): support access expires at 10:21; Mrs Okafor extends it by 3 days.
    - Day 7: deposits held report matches the old PMS's last list; Tunde ticks the last item on the setup checklist.

## What can go wrong
- **Two people adding rooms at once:** if the specialist and Tunde both create 412, the second sees "Room 412 already exists." and nothing from that batch is saved. In the builder, numbers that already exist show struck through ("Room 412 already exists, so it's skipped.") and are never overwritten.
- **Someone else tries to set up rooms:** a front desk agent who opens Rooms sees "Only a GM or the owner can set up rooms. Ask your GM." The server refuses the request whatever the screen shows.
- **Connection drops mid-setup:** the page shows the rooms already saved, the buttons say "Needs a connection", and nothing is queued. A **Create** that didn't reach the server created nothing.
- **Rooms from the old PMS file instead of by hand** (Settings › Data import › Rooms): the same rules by row, e.g. "Row 41: Room 412 appears twice (row 12)" and "Row 58: Room type EXEC doesn't exist at Kora Victoria Island. Did you mean EXK?". Numbering the builder can't express (`A101`) comes in this way or one room at a time with **Add room**.
- **Wrong scope in the file:** a file has no hotel column; it goes into the hotel selected in the top bar, and a room type or plan code of another hotel is "doesn't exist at Kora Victoria Island".
- **Dates:** day first, as the template says: "03/04/2026" is 3 Apr 2026; "31/11/2026" is "Not a real date".
- **Money with float noise:** "125000.0000001" from Excel is "Use at most 2 decimals"; amounts are read from the cell text.
- **Undo after 24 hours:** "Imports can be undone for 24 hours. This one was applied at 14:05 on 2026-11-13." Finance or the owner corrects by hand.
- **Undo after someone used a record:** if finance had already received a company transfer on Acme since the opening balances were imported, undo voids the others and keeps Acme's, listed: "VI/2610/0214 · Acme Energy Ltd has a payment received since". A booking checked in, changed or paid against since its import is kept the same way.
- **Import while the desk is booking:** a front desk booking that takes the last Junior Suite during the import wins or loses under the same lock; the import never exceeds the limit.
- **Unbalanced ledger opening file:** "Debits ₦… and credits ₦… don't match for Kora Hospitality Ltd. Put the difference on an account you choose." Nothing is applied.
- **Device stolen during the week:** Tunde revokes it; its queued commands are rejected and listed for him.
- **Support access expires mid-task:** the specialist's session ends; nothing they started is half-applied, because each batch is one transaction.

- **Hotel name already taken:** "Kora Lekki is already a hotel in this group." If the name belongs to an archived hotel: "Kora Port Harcourt is archived. Restore it, or use another name."
- **Company archived while the hotel sheet was open:** "Kora PH Ltd was archived. Choose another company."
- **Two people editing the same hotel:** the second save says "Tunde changed Kora Victoria Island at 14:02. Reload to see the change, then save again." Nothing is overwritten.

## Later: opening Kora Lekki
The group now has four hotels and "All hotels" is selected in the top bar.
1. *Does:* Mrs Okafor opens **Settings › Hotels**, which lists the 4 hotels, and clicks **Add a hotel**. In the side sheet: Name `Kora Lekki`; Owning company (Kora Hospitality Ltd, already chosen as the company that owns the most hotels); Street `Plot 7 Admiralty Way`; Area `Lekki Phase 1`; State `Lagos`; LGA `Eti-Osa`; check-in 14:00 and check-out 12:00 already filled. She clicks **Add hotel**.
2. *Sees:* the sheet closes, the top bar switches to Kora Lekki, and its settings open with "Kora Lekki added" and **Next steps for Kora Lekki**: **Set up rooms**, **Invite the team**, **Register devices**. **Invite the team** opens Members with the invite already limited to Kora Lekki.
3. *Sees, with Kora Lekki selected:* **Members and roles** shows only Adaeze and Kunle (each marked **Whole group**) and "Nobody works only at Kora Lekki yet. Invite its managers and staff." until its GM joins; **Devices** says "No shared devices at Kora Lekki yet". Choosing **All hotels** shows everyone and every device again, each with its hotel.
4. *Behind the scenes:* one transaction creates the hotel and its audit event; its business date is the calendar date in Lagos. Everyone with whole-group access sees it in their hotel switch; people limited to other hotels don't until someone gives them access.

If a hotel later closes, **Archive hotel** at the foot of its settings shows what happens ("Its 72 rooms, history and reports are kept. 3 devices are signed out and revoked.") and asks for a reason; the hotel leaves the switch and waits under **Archived** with **Restore**.

## Targets
- Organization, entity and property created: under 10 minutes.
- 4 room types and 120 rooms by hand: under 10 minutes; one block of rooms on a floor in under 1 minute and 2 clicks after typing.
- Each import: template download to preview in under 3 minutes for a 3,000-row file; progress shown for large files.
- Every error points to a row and a column in plain words.
- Whole setup to parallel run: within 3 working days with Vento's help.
- Zero overbooked dates and zero unbalanced opening entries at go-live.

## Becomes tests
No journey spec of its own: each item names the feature specs that prove it (API tests under `apps/api/src/`, browser specs under `apps/web/e2e/`).
- Onboarding creates organization, entity and property in one go; the creator is `owner`; audit events exist (`apps/api/src/tenancy/tenancy.test.ts`, `apps/web/e2e/onboarding.spec.ts`).
- Completing the hotel's address and the company's RC number and TIN ticks the checklist step; an added hotel appears in the hotel switch and the switch moves to it; archiving a hotel revokes its devices; a GM edits only the check-in and check-out times (`apps/web/e2e/hotels.spec.ts`).
- Members and Devices follow the hotel switch, and Home's per-hotel people and device counts match them (`apps/web/e2e/hotel-switch.spec.ts`, `apps/api/src/tenancy/hotel-switch.test.ts`).
- Tunde (GM, `rooms.setup`) creates the 4 room types (`STQ`, `DLK`, `EXK`, `JRS`) and 120 rooms with the builder in one transaction; the per-type counts are 36 / 48 / 28 / 8; a room in two lines keeps **Create** disabled; a front desk member is refused by the server (`apps/api/src/rooms/room-batch.test.ts`, `apps/api/src/rooms/rooms.test.ts`, `apps/web/e2e/rooms.spec.ts`).
- **Mark 120 inspected** writes one `room.status_changed` per room with reason "Set up" and can be undone; before go-live no reason is asked and no exception is raised (`apps/api/src/rooms/room-batch.test.ts`, `apps/web/e2e/rooms.spec.ts`).
- Set up for Lagos adds VAT, Lagos consumption tax and service charge marked To verify; the checklist step is done only once each is verified and a guest transfer account exists (`apps/api/src/finance/taxes.test.ts`, `apps/api/src/finance/payments.test.ts`).
- Room import reports duplicate room numbers and unknown room type codes by row ("Did you mean EXK?"); undo removes rooms with no history (`apps/api/src/imports/data/data-import.test.ts`, `apps/web/e2e/data-import.spec.ts`).
- Guest import skips invalid rows and flags rows already in Vento by phone or email without changing them; name-only matches are listed to check (same test). Merge on #41 comes with the guest list (Stage 4).
- City ledger opening balances need the right to set credit (owner or finance) and a hotel of the importing hotel's company on every row; undo within 24 hours voids them; the same old invoice number is already in Vento until then; ageing uses original invoice dates (same test). One brought in after the trial balance posts Dr 1220, Cr 3030 once and its undo reverses it, racing the trial balance safely (`apps/api/src/imports/data/opening-controls.test.ts`).
- Future reservation import reports an over-capacity row with room type and date, imports the rest, a night sold meanwhile is a conflict, and never exceeds the overbooking limit; re-import is idempotent by booking reference (same test).
- Deposits from the import appear in Deposits held as Brought forward, refused once the hotel is live (same test).
- Device registration binds to the property; a revoked device's queued commands are rejected and none is applied, a replay of one already applied included, and a fresh PIN sign-in on it is refused (`apps/api/src/devices/devices.test.ts`, `apps/api/src/devices/revoked-queue.test.ts`, `apps/web/e2e/devices.spec.ts`). The server keeps no list of the rejected commands; showing them to a manager is the device's job.
- Invited staff set a PIN and sign in on a shared device; default limits from the matrix apply (`apps/api/src/devices/devices.test.ts`, `apps/web/e2e/team.spec.ts`, `apps/web/e2e/devices.spec.ts`).
- Before go-live the business date follows the calendar at 06:00; the first night audit closes 16 Nov, rolls the business date to 17 Nov and sets `live_since`; its day close brings forward the imported opening balances: deposits on guest folios and the city ledger opening invoices, counted at their own hotels; an opening invoice is dated its hotel's business date when it is imported, so one imported on the go-live business date itself (or any later day) is that day's movement in the close, not brought forward (`first-audit.test.ts`) (`apps/api/src/night-audit/night-audit.test.ts`, `apps/api/src/night-audit/first-audit.test.ts`). Ledger opening balances balance (Stage 5); their accounts payable equals the open bills and their stock accounts cover the opening stock, in either import order (`apps/api/src/imports/data/opening-controls.test.ts`).

## Open questions
- *Settled (owner, 1 Dec 2026, data import spec decision 2):* rate plans aren't imported; they're created by hand with the plan builder, which takes under 10 minutes (the rate plans spec's Open question 17 had expected them in the brick 17 import). Seasons and date prices are set in the Rate calendar.
- **First business date:** what is the property's business date between setup (12 Nov) and go-live (16 Nov), and what date do deposits imported on 14 Nov post on? *Answer (owner, 30 Nov 2026, night audit spec decision 4):* until the first night audit the business date follows the hotel's calendar, moving at 06:00 each morning, so it was 13 Nov on 13 Nov and 16 Nov on the parallel run day; the first night audit closes the go-live day and makes the hotel live (decision 0036).
- **Room status at the start of the parallel run:** step 3b marks all 120 rooms inspected on 13 Nov, but on 16 Nov about 75 rooms are occupied in the old PMS and some are dirty. How do in-house stays and real room statuses reach Vento before the first check-out? Linked to the folio history question below. *Partly answered (tape chart, brick 7):* on go-live morning the GM marks the dirty rooms from the tape chart or the phone day list; in-house stays come with import (brick 17): on go-live morning in-house guests come in as checked-in stays with their room and a registration marked "Registered before Vento".
- **Opening balances as-of date** when they're imported days before go-live and change during the parallel run: re-import the difference, or post adjustments? *Partly answered (owner, 30 Nov 2026, night audit spec decision 4):* opening balances are as of the start of the first business date (the old system's last close) and are the first day close's brought forward. *Settled (owner, 1 Dec 2026, data import spec decision 3):* opening balances are as of the go-live business date; a booking or deposit taken during the parallel run comes in with a top-up import before the first night audit (rows already imported are skipped), and after go-live deposits are taken at the desk.
- **Can Ibrahim's night limit be set at invite?** (Settled: staff set their own PIN from the account menu after joining; a manager can reset it. Decision 0022.)
- Is there a **parallel-run comparison** screen, or does Tunde compare reports by hand?
- Does the old PMS's **folio history** for in-house guests come across, or only balances?
- Who in Vento's team does onboarding, and is it part of the subscription?
- *Settled (owner, 29 Nov 2026, brick 12):* Stage 1 needs corporate accounts and city ledger opening balances to go live, so the minimum came into Stage 1: corporate accounts with credit limits, opening balances as invoices of kind opening, numbered invoices, receipts from bank lines and statements (brick 12); their import screens are brick 17.
- Which legacy PMS export formats are supported first (already an open question in DOMAIN).
