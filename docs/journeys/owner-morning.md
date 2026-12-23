# Owner's morning

## Who, goal, device, stage
- **Who:** Mrs Adaeze Okafor, owner (`owner`) of Kora Hotels Group. Tunde Bello (GM, Kora Victoria Island) receives her note.
- **Goal:** in under 2 minutes, know how her four hotels did yesterday, look at anything unusual, ask about it, and check whether Acme Energy is paying.
- **Device:** her own phone (mid-range Android, mobile data), WhatsApp, then the Vento web app signed in with password + 2FA (session remembered on this personal device).
- **Stage:** 1 (owner's daily report; corporate accounts with balances, ageing and statements in brick 12, the City ledger ageing report in brick 15). The bar void needs stage 3, group home stage 6 (see Open questions).
- **Screens:** 20 owner's daily report and Leakage, 28 audit trail drawer, 45 receivables (city ledger), 15 city ledger ageing, 1 group executive home, 29 notifications, Finance overview (Stage 5, no design of its own; tiles from ExecHome), Analytics (Stage 6 brick 1, no design of its own; tiles and rows from ExecHome).

**Setting:** Thursday 26 Nov 2026, 07:00. Night audit closed business date 25 Nov at Kora Victoria Island at 01:01 (`night-audit.md`) and at Kora Abuja at 01:12. Everything in the report happened in `front-desk-morning.md`, `room-attendant-shift.md`, `waiter-dinner-service.md` and `night-audit.md`.

**As built in Stage 1 (brick 16, `stage-1-owner-report.md`):** step 1 arrives by **email**, not WhatsApp (no provider yet), within a few minutes of each hotel's night audit closing, one email per hotel to owners, group admins and that hotel's GM. Its subject is "Kora Victoria Island · 25 Nov 2026: 71% occupied, ₦18.6M revenue, 9 exceptions"; its first line is the WhatsApp summary below, then the numbers, the exceptions by type with names, reasons, approvers and amounts, and "Open the full report: {link}". Step 2 is **Leakage** (`/leakage?hotel=…&date=…`), the same report on screen with date arrows. Step 3's line opens the reservation, whose Audit trail shows the steps (one more tap). Notes and Mark reviewed (steps 4–5, 8) and quick turns, comps and POS voids wait for their bricks; `report.viewed` isn't recorded. Try it on the demo: sign in as `adaeze@kora.example`, open Leakage, pick Kora Victoria Island (last night: a discount, a refund, a waived penalty, a reversed check-in, two cash variances and the Room 304 quick turn); Kora Abuja says "No exceptions for …".

**As built in Stage 3 (brick 4, `stage-3-voids-and-comps.md`, ⚑ 6):** step 5 works on Leakage for last night: "POS voids after send" lists the Pool bar's table 3 as two lines (1 × Hennessy VS ₦18,000.00 and 2 × Asun ₦20,000.00, ₦38,000.00 together), each "Rung and voided by Femi · no second person", reason "Entered on the wrong table: re-rung on table 6". The re-rung table 6 check is not linked or found by item match (⚑ 6); the reason names it. Comps list as "Comps" with who rang, who comped, the reason, the approver and the menu price.

**As built in Stage 2 (brick 9, `stage-2-quick-turns.md`):** steps 3–4 work on Leakage. The quick turn sits in its own card, "Quick turns · revenue, not a reduction", and reads in facts; prices are all-in now, so it says "Charged ₦120,000.00 (full night), taxes included". Its line opens the reservation (the audit trail is one more tap, as in step 3's list). The notes button at the end of the line opens the side panel with "Your note", **Ask Tunde** and **Mark reviewed** (step 4); Tunde answers from the same panel. Tunde gets a bell alert, "Adaeze Okafor asked about Room 304 · Quick turn" with the note's first line, whose **Open the exception** opens Leakage on 25 Nov with that panel open. Step 5's POS void waits for Stage 3.

**As built in Stage 2 (brick 6, `stage-2-notifications.md`):** besides the email, each hotel's close puts "Night audit finished · Business date 25 Nov · Kora Victoria Island" in the bell for the owners and that hotel's GM, and a run that stops puts "Night audit for 25 Nov stopped" under **Needs action**. The note to Tunde in step 4 will reach his bell the same way when notes on exceptions are built (brick 9). Try it on the demo: sign in as `adaeze@kora.example`, choose All hotels, open the bell (one alert per hotel) and **See all**.

## The walkthrough

1. **06:58 The report arrives.**
   - *Does:* opens WhatsApp.
   - *Sees:* four messages from Vento Hotels, one per property (format is an open question). Kora Victoria Island:
     > Kora Victoria Island · 25 Nov 2026: Occupancy 71% (85 of 119) · Average room price ₦159,000 · Revenue ₦18.6M · Collected ₦8.9M. Exceptions (9): 1 discount above 10% (Chiamaka, approved by Tunde) · 1 quick turn (Room 304, Chiamaka) · 2 POS voids after send (Calabash ₦10,000, Pool bar ₦38,000, approved by Femi) · 1 comp ₦6,000 (Femi) · 1 cash variance ₦1,000 short (Calabash, Halima) · 1 bill open past closing (Calabash table 15, Emeka) · 2 room discrepancies resolved (Room 406, Room 402). Full report: {link}

     Kora Abuja: "Kora Abuja · 25 Nov 2026: Occupancy 73% (76 of 104) · Average room price ₦142,000 · Revenue ₦14.6M · Collected ₦6.9M. No exceptions for 25 Nov 2026." Kora Ikeja GRA and Kora Port Harcourt follow the same format.
   - *Behind the scenes:* queued by each property's night audit, rendered from the frozen 25 Nov reports, sent through the `WhatsAppProvider` and by email. Available room nights exclude 503 (out of order). The day use in 304 adds to revenue but not to room nights. Delivery status logged (#43).

1b. **06:59 (until brick 16) The manager's flash.**
   - *Does:* before the daily report is sent (brick 16), Adaeze opens **Reports › Manager's flash** at Kora Victoria Island.
   - *Sees:* 25 Nov from its day close: Occupancy 71% (85 of 119 rooms · month to date), Average room price (ADR), Room revenue per room (RevPAR), total revenue; room revenue, food, drinks, other, taxes and service charge, payments received and refunds for the day and the month to date; "From night audit's close of 25 Nov 2026 · closed 01:01 by Ibrahim Musa". **Discounts** lists Chiamaka's discount with Tunde as approver, and a By staff table.
   - *Behind the scenes:* read from the frozen day closes (decision 0036), so the flash and the owner's report always agree.

2. **07:00 Open the full report.**
   - *Does:* taps the link. The app opens signed in.
   - *Sees:* #20 on mobile: the numbers first, then exceptions grouped by type, each a row: type, amount, staff, reason, approver. Calm colours: rose only for unresolved items. Right now, nothing is unresolved.
   - *Behind the scenes:* the link is a normal app URL, not a public page: it opens only for a signed-in member with "View owner's daily report and leakage alerts" (owner, GM, finance). Audit event `report.viewed`.

3. **07:01 Drill into the quick turn.**
   - *Does:* taps "Room 304 checked out 2 h 50 min after check-in … · ₦120,000.00" under **Quick turns · revenue, not a reduction**.
   - *Sees:* the audit trail drawer (#28) for the stay, in order:
     - 11:40 Walk-in created · Standard Queen · BAR ₦120,000.00 · Chiamaka · PC 1
     - 11:41 Paid ₦147,000.00 by POS terminal · ref MP-RRN-… · Chiamaka
     - 11:42 Registration captured · key issued · Chiamaka
     - 14:30 Checked out · reason "Guest's flight moved forward" · Chiamaka
     - 15:10 304 clean · Blessing; 15:25 inspected · Grace
   - The exception reads: "Room 304 checked out 2 h 50 min after check-in. Charged ₦120,000.00 (full night), taxes included. No refund." (prices are all-in by default; Chiamaka Eze is named as who checked in).
   - *Behind the scenes:* quick turns are generated from audit events against a configured threshold. The copy states facts, names who was on record, and stops; no "suspicious".

4. **07:01 Ask the GM.**
   - *Does:* taps the line's notes button, types "Tunde, please confirm the 304 guest's ID matches the registration card. Thanks." under **Your note** and taps **Ask Tunde**.
   - *Sees:* "Note sent to Tunde Bello". The exception now shows "Asked Tunde · 07:01" instead of a resolved tick.
   - *Behind the scenes:* note stored on the exception (append-only) and sent as a bell alert to Tunde alone (#29, kind `exception_asked`, in the same transaction): "Adaeze Okafor asked about Room 304 · Quick turn", the note's first line, **Open the exception**. Audit event `exception.note_added` naming Tunde. Chiamaka isn't notified and can't see the exception (no `leakage.view`). Later, **Mark reviewed** turns the line to "Reviewed by Adaeze · 07:20" (`exception.reviewed`); **Reopen** undoes it (`exception.reopened`).

5. **07:02 The voided bar bill.**
   - *Does:* taps "POS void after send · Pool bar · ₦38,000.00".
   - *Sees:* "Pool bar · Table 3 · ₦38,000.00 · 21:40 · Rung by Femi · Voided after send · Reason: entered on wrong table, re-rung on table 6 · Approved by Femi." Below, the linked bill: "Table 6 · same items · ₦38,000.00 · 21:42 · paid POS terminal ₦46,550.00 with tax lines."
   - *Behind the scenes:* the drawer shows the device (bar tablet), the original ticket time and the re-rung bill found by item match. Femi approved his own void because the F&B manager role can void after send without approval; see Open questions.
   - *Does:* taps "Mark reviewed".

6. **07:03 Acme's balance.**
   - *Does:* opens **Corporate accounts** (Front office in the menu; ⌘K "Acme" comes with the command palette brick) → **Acme Energy Ltd**, with All hotels selected.
   - *Sees:* the account page (#10): "Acme Energy Ltd · CL-0001 · TIN 10293847-0001 · RC 845512 · 30-day terms · Pays for room nights". **Balance ₦4,810,000.00** (₦4,420,000.00 before Mr Ajibola's KHL-000119 yesterday) · **Credit limit ₦15,000,000.00** with the meter and "₦10,190,000.00 left" · **Past terms ₦1,720,000.00** (rose) · Room nights this year. Ageing: 0–30 days ₦3,090,000.00 · 31–60 days ₦1,720,000.00 · 61–90 ₦0.00 · 90+ ₦0.00. Invoices: "Opening balance · VI/2610/0214 · 12 Oct 2026 · ₦3,720,000.00 · open ₦1,720,000.00 · Part paid · 15 days past terms", "Opening balance · VI/2611/0362 · 2 Nov 2026 · ₦2,160,000.00", KHL-000118 (Mr Okonkwo, ₦540,000.00) and KHL-000119 (Mr Ajibola, ₦390,000.00), each Open. Payments received: "23 Nov · Zenith ••••4471 · TRF FROM ACME ENERGY LTD CL-0001 · ₦2,000,000.00 · Kunle Ade · applied to VI/2610/0214". Contact: Olumide Bassey, phone, billing email and address.
   - *Behind the scenes:* balance = invoices − receipts with Kora Hospitality Ltd, derived; receipts applied oldest first, so the ₦2,000,000.00 went to the 12 Oct opening balance; ageing from issue dates (opening balances keep their old dates, `going-live.md` step 7), past terms from due dates. If Kunle has already received Acme's ₦540,000.00 line of 24 Nov from Cash › Matching, the balance is ₦4,270,000.00 and the 12 Oct balance has ₦1,180,000.00 open: oldest first, whatever the transfer's narration says (choosing invoices is Stage 5).
   - *Does:* taps **Statement** → Kora Hospitality Ltd, 1 Oct – 25 Nov 2026 → **Download PDF**, and forwards it to Acme's accounts contact from her own email. (Since Stage 5 brick 4 the statement goes from Vento on the 1st, and **Send now** sends it today; the account's **Statements and reminders** shows whether it was delivered.) Asks Tunde by WhatsApp to call Acme about the October balance (notes on an account aren't in Stage 1).

7. **07:04 Group home.**
   - *Does:* taps Home.
   - *Sees:* group executive home (#1). First the group's day, summed: arrivals and departures with progress, in house, rooms out of order and approvals waiting (no ADR, RevPAR or revenue on Home: those are in Analytics and Finance). Then **Needs you now**, the one list of what's waiting on her: the approval waiting, any hotel whose night audit didn't close yesterday, "3 cashier shifts with a difference" in the last 7 days, an invite not accepted and the hotels with no shared device yet. Then **Each hotel today**, one card per hotel two by two (arrivals and departures with progress, in house, out of order, last close). Then **Exceptions yesterday**: "All 4 hotels · business date 24 Nov", one cell per type with its count and naira total (Voids 1 · ₦12,000.00, Cash variances 1 · −₦7,500.00), and **Open Leakage** (Stage 1 close-out).
   - *Then:* taps the Kora Abuja card to see that hotel's day (its Home as its GM sees it: arrivals, departures and in house with progress across the top; Needs you now with anything open at that hotel, from approvals to room discrepancies and urgent work orders; then the last night audit, exceptions yesterday, open bills and staff on duty, each opening its screen), and **All hotels** in the banner to come back. The top-bar hotel switch offers the same: **All hotels** first, then each hotel.
   - *And:* every page now shows Kora Abuja until she chooses All hotels: Members lists its people with her, Kunle, Yetunde and Tolani marked Whole group, and Devices says it has none yet. Each page names its scope above its title ("Kora Abuja", "All hotels", or "Whole group" on Permissions and limits).
   - *Behind the scenes:* group figures read from the closed business dates of each property, so a property still before its audit shows its last closed date with a label.

7b. **07:05 The money (Stage 5, finance home).**
   - *Does:* taps **Finance** in the menu, with All hotels still chosen.
   - *Sees:* the Finance overview: "December so far, to 13 Dec · Compared with 1–13 Nov" (the period follows the business date; before a month's first night audit it reads "November in full · Compared with October"). **This month**: **Sales**, **Costs** and **Profit** side by side, each in whole naira with its change in words ("₦1.2M more than this time last month", or, in the first month on Vento, "Books start 1 Dec 2026: nothing earlier to compare" when the books start after the dates compared, else "Nothing in the books for 1–13 Nov to compare"; Analytics can still compare those months from the old system's figures, fix brief D14) and a bar under them, "Costs were 72% of sales". A month in the red reads **Loss** with the amount in rose. Under them: "Sales and costs are what was earned and incurred, paid or not, before VAT, consumption tax and service charge", then what isn't in the books yet: "₦7,442 of sales not counted yet: in Suspense" (with **Map charge codes** for finance), "No wages in the books for this period yet, so profit is before wages." and, at Victoria Island, "No cost of food and drink in the books for this period yet, so profit is before it." Then **Cash**: **Cash in the bank** ("3 companies' bank accounts, to 14 Dec" and "Not matched with the statement yet") and **Petty cash** ("Held at 4 hotels"); and **Owed**: **Owed to us** ("₦1.7M overdue") and **We owe** ("₦120k due this week · ₦80k overdue").
   - *Then:* taps **Owed to us** → Corporate accounts on **Owes**; back, taps **We owe** → Finance › Bills on **Overdue**; taps **Profit** → the P&L for the month (the company's, as every one of its hotels is in view; with one hotel chosen, that hotel's).
   - *Behind the scenes:* one read-only call, `finance.overview`, for the hotels she may see: sales and costs from the posted ledger's income and expense accounts (so VAT, consumption tax and service charge aren't in them; opening balances left out), income waiting in Suspense, wages and cost of sales the period has none of, bank balances from the ledger to today's business date with the last month signed off in Finance › Bank, petty cash, open city ledger and open supplier bills now. Her menu no longer lists the staff screens (My rooms, Inspections, Room checks, Lost and found, Restaurant & bar); she still opens them through Preview as role. Kunle reaches the books through **Accounting ▾ → Journals**.

7c. **07:06 How the group is doing (Stage 6 brick 1, Analytics).**
   - *Does:* taps **Analytics** in the menu, with All hotels still chosen.
   - *Sees:* "All hotels · December so far, to 21 Dec · vs 1–21 Nov" and "Figures run to last night's audit." Five tiles, each with its change: **Occupancy** ("4.2 pts up on Nov"), **Average room price**, **Room revenue per room**, **Total revenue per room** (each with its code, ADR, RevPAR or TRevPAR, in small text under the name and what it means at the foot) and **Revenue** in short naira ("₦48.2m"), with "Before VAT, consumption tax and service charge." under Revenue. Then the trend chart (Occupancy or Room revenue per room, this period solid, the comparison dotted), **Hotels** (one row per hotel with the same five figures and changes, highest revenue first, total last; Victoria Island has the highest ADR, Port Harcourt the lowest), **Revenue by department**, **Revenue by channel** ("Room revenue by where the booking came from": Booking.com, Expedia, the booking site, walk-ins, corporate, WhatsApp, phone) and **On the books** ("From tonight, 21 Dec"): "Next 30 nights · … room nights · …% · ₦… · ADR ₦…" and the same for 90 nights, with a bar per night (Christmas and New Year strong, Kora Abuja's corporate group in January).
   - *Then:* taps the **Kora Victoria Island** row: the hotel switch moves to it and the page shows that hotel alone, without Hotels. She picks **All hotels** again, then **Year to date**: it compares with **Last year** only (Previous period is hidden). With no figures from before go-live yet, each change reads "No figures for …" and the dotted line is absent; On the books says when same time last year starts ("Kept from 12 Dec 2026. Same time last year shows from 12 Dec 2027.").
   - *Behind the scenes:* two read-only calls, `analytics.overview` and `analytics.onTheBooks`, with `analytics.view` and the `analytics` switch. Every figure comes from closed night audits only (day close figures version 2): each hotel-day's room revenue, occupied and available room nights are added up first, then divided once, so a hotel's figures equal its Manager's flash and All hotels is the sum of the hotels, never an average. A hotel whose audit is behind is named under the header ("Kora Abuja to 19 Dec"); a hotel not live yet is named too ("Kora Lekki isn't live yet."). On the books counts confirmed and in-house stays, live. Offline, the last figures stay with "You're offline. Figures as of 07:42." Past figures from the old system come with brick 1b.

7d. **07:08 One quick question (Stage 6 brick 1c, Ask Vento).**
   - *Does:* back on Home, types "Who owes us money?" in the **Ask Vento** box (or taps the sample chip).
   - *Sees:* **Ask Vento** opens with "Looking at your figures…", then one or two sentences with the companies' total, what is past their terms and the largest three, and **Open Corporate accounts, owing**. Her question is at the top of **Your recent questions**; a question Vento can't answer gets "I can't answer that from Vento yet. …" with what it can answer.
   - *Behind the scenes:* `askVento.ask` with `analytics.view` and the `ask_vento` switch (a paid add-on, on for the demo). The model (Claude, or the scripted model with no key) only picks Vento's read-only tools and writes the sentences; every figure comes from the services the pages use, within her hotels, and the buttons come from the tools. The question is stored for her alone and audited as `ask_vento.asked` without its words; 40 a day.

7e. **07:09 And last month? (Stage 6 brick 1d, follow-ups).**
   - *Does:* under the answer, the box now reads "Ask a follow-up…". She types "And last month?" and presses Ask.
   - *Sees:* the follow-up and its answer appear under the first one, with "2 questions in this conversation" and a **New question** button above. In **Your recent questions** the conversation reads "Who owes us money?" with "2 questions". She taps **New question** and the box is empty again, with the sample questions.
   - *Behind the scenes:* the same `askVento.ask` with the conversation's id. Vento checks the conversation is hers and from today, sends the model the earlier question and the words of its answer (never the tools' figures) after the cached rules and tools, and the model calls the tools again for last month. Up to 10 questions a conversation; each counts toward her 40 a day. The audit event marks it as a follow-up.

7f. **07:10 How can I fill January? (Stage 6 brick 1e, the whole hotel and suggestions).**
   - *Does:* asks "Which rooms are out of order?", then "How can I fill January?".
   - *Sees:* each hotel's rooms out of order with the reason and since when, and **Open Housekeeping, out of order**. For January: the room nights booked over the next 90 nights, then a quieter block headed **Suggestion** ("With … of … room nights booked over the next 90 nights, consider a January rate for companies …") and "A suggestion from Vento — check before acting."
   - *Behind the scenes:* ten more read-only tools (reservations, rooms and prices, housekeeping, maintenance, restaurant and bar, stores, money and night audit, staff, approvals, the daily exceptions), each calling the service its page uses and each behind its module switch and the read permission of that page; lists stop at 10 with how many more; no guest names and no typed notes. The model returns the answer and the suggestions as separate JSON fields (structured output); the suggestions are stored on the question.

8. **Done.**
   - *Sees:* total time from opening WhatsApp: 1 minute 50 seconds.
   - *Behind the scenes:* later, Tunde answers the note: "ID checked, matches. Guest is a regular." He resolves it with that reason; the exception shows resolved with his name.

### Folio exceptions (brick 10)
The report gains these lines, each with names and amounts, on the business date of the action (live hotels only):
- "Void · Room 2xx · ₦6,500.00 Minibar · Chiamaka Eze · Reason: posted to wrong room" (with "Approved by Tunde Bello" when asked). Undo within 8 seconds and moves aren't voids.
- "Correction · Room 501 · ₦180,000.00 room night 23 Nov · Kunle Ade · Reason: …".
- "Refund · VI-2611-0419 · ₦45,000.00 by transfer · Tunde Bello · Reason: double payment · Approved by Kunle Ade" (every refund, of any size).
- "Market rate · Room 405 · $10.00 at ₦1,655/$ (CBN ₦1,620) · Chiamaka Eze · Reason: …".
- "Walk-in not paid · Room 302 · ₦295,800.00 · Chiamaka Eze · Reason: guest paying by transfer shortly" (historic: replaced by Pay later and Not covered in brick 13b).
- "Check-out reversed · Room 405 · Kwame Asante · checked out 07:40 by Chiamaka Eze, reversed 08:05 by Tunde Bello · Reason: wrong guest".
The audit events carry `exception` and `liveProperty`; brick 16 builds the report from them.

### Matching exceptions (brick 11)
- "Unmatched payment · Bank line not matched · Zenith ••••4471 · ₦92,000.00 from A.B. TRADING · 22 Nov · 3 days" and, on the desk side, "Unmatched payment · Transfer ₦450,000.00 · ref 100004…1235 · Kwame Asante · Room 405 · taken by Chiamaka Eze 24 Nov · not matched for 3 days": derived from the matching state (`matching.aged`), not from an audit event.
- "Set aside as other income · ₦71,050.00 · Moniepoint · Calabash · 24 Nov · Tunde Bello · Reason: bar sale on the Calabash terminal before the POS module"; automatic terminal settlements aren't listed.
- "Match undone · ₦150,000.00 transfer · Ngozi Okafor's deposit · matched automatically 25 Nov, unmatched by Kunle Ade · Reason: wrong account".
- Tapping one opens Cash › Matching at that hotel.

### City ledger exceptions (brick 12)
- "Credit limit exceeded · Acme Energy Ltd · ₦390,000.00 from Room 4xx (Kayode Ajibola) · now ₦4,810,000.00 of ₦4,500,000.00 · Chiamaka Eze · Reason: company confirmed payment · Approved by Tunde Bello": every settlement over a limit, approved or by a GM or finance themselves.
- "Setup changed · Acme Energy Ltd credit limit ₦15,000,000.00 → ₦4,500,000.00 · terms 30 days · Kunle Ade · Reason: …": every change of a limit or terms, up or down.
- "Match undone · City ledger receipt · Acme Energy Ltd · ₦540,000.00 · Zenith ••••4471 · 24 Nov · Kunle Ade · Reason: wrong company" (the 8-second Undo isn't one).
- "Check-out reversed · … · invoice KHL-000119 voided".
- Settlements within the limit, invoices, receipts and prints aren't exceptions; overdue balances are the City ledger ageing report (brick 15).
### Stay covered (brick 13b)
- "Pay later · Room 404 · Ngozi Okafor · ₦186,000.00 not covered at check-in · Chiamaka Eze · Reason: Pays at check-out · Approved by Tunde Bello" (`stay.pay_later_used`, `exception: 'pay_later'`): every check-in, walk-in or in-house extension that went ahead without the stay covered, approved by a GM or finance, or by one of them on their own permission. A check-in undone within 8 seconds isn't one.
- "Not covered · Room 302 · Emeka Okoro · Paystack transfer of ₦295,800.00 not received · Chiamaka Eze", "… checked in offline at 13:05, ₦186,000.00 not covered when it synced", "… extended 1 night at night audit · ₦147,000.00 · Ibrahim Musa" (`stay.not_covered`, `exception: 'not_covered'`): cover that fell through after the guest was already in the room.
### Paystack (brick 11b)
- Setup changed: "Paystack key changed · Kora Hospitality Ltd · Kunle Ade · 09:14" (`paystack.key_changed` with `exception: 'setup_changed'`); connect, change key and disconnect also email her at once. Cash collected includes "Paystack ₦…"; automatic Paystack settlements and fee differences aren't exceptions.

### Self-approved by the owner (Stage 5, decision 0041)
Adaeze's own back-office actions never wait for anyone: a manual journal or reversal she presses **Post** on posts at once ("Journal JE-KHL-26-11-0004 posted"), a credit note she issues is numbered at once ("Credit note KHL-CN-000002 issued"), her bill above what was received, her own stock count above the limit, her requisition and a transfer she took herself complete the same way. Each one is on the next report under **Self-approved by the owner**, with the kind, reference, hotel and amount:
- "Credit note · KHL-CN-000002 · Kora Victoria Island · ₦73,500.00 · Adaeze Okafor · Reason: Rate correction", on the hotel's report for the business date it happened.
- "Manual journal · JE-KHL-26-11-0004 · Kora Hospitality Ltd · ₦80,000.00 · Adaeze Okafor", in the company section.
Her bill above what was received isn't repeated here: its "Bills above what was received" line ends "· self-approved by the owner". No line on a day she self-approved nothing. A group admin, GM or finance still needs a second person.

## What can go wrong
- **Report not sent:** if night audit hasn't finished at a property by the send time, she gets "Kora Victoria Island: night audit for 25 Nov not closed yet. Report will follow when it is." She never gets a report with half the numbers.
- **WhatsApp delivery failed:** email still arrives; the failure shows in the message log (#43) and to the GM.
- **Link opened by someone it was forwarded to:** they see the sign-in page; without the permission, "You don't have access to this page."
- **Slow mobile data:** the report page shows the numbers first (small payload), exceptions load after; tested on slow 3G.
- **No exceptions:** "No exceptions for 25 Nov 2026." Nothing else.
- **Exception unresolved for days:** stays rose at the top of the next report with its age: "Open since 25 Nov · Asked Tunde".
- **A finance correction after audit** (the duplicate laundry on the Okoro folio, `night-audit.md`) appears in the 26 Nov report as a post-audit correction, not by changing the 25 Nov report.

## Who sees what
| | Owner | GM (Kora Victoria Island) | Finance | Front desk, cashier, waiter |
|---|---|---|---|---|
| Owner's daily report, all properties | ✓ | Kora Victoria Island only | ✓ (their entities) | – |
| Leakage screen and exceptions | ✓ | Kora Victoria Island only | ✓ | – |
| Add note / resolve exception | ✓ | ✓ (own property) | ✓ | – |
| City ledger ageing | ✓ | Kora Victoria Island accounts | ✓ | – |
| Analytics (Stage 6) | ✓ All hotels or one | Kora Victoria Island only, no Hotels | ✓ | – |
| Ask Vento (Stage 6, paid add-on) | ✓ All hotels or one | Kora Victoria Island only | ✓ (no Home box) | – |

Staff named in exceptions never get a notification that they were named; their manager does.

## Targets
- WhatsApp summary readable in 30 seconds.
- Link to full report: under 1 s on a mid-range Android phone with mobile data (numbers first).
- Each exception to its audit trail: 1 tap.
- Whole morning check: under 2 minutes.
- Report sent within 10 minutes of night audit finishing (or at the configured time).

## Becomes tests
No journey spec of its own: each item names the feature specs that prove it (API tests under `apps/api/src/`, browser specs under `apps/web/e2e/`).
- After night audit, the owner's daily report job produces one summary per property with occupancy, ADR, revenue, collected and exceptions grouped by type with staff names (`apps/api/src/owner-report/owner-report.test.ts`).
- Kora Abuja with no exceptions renders "No exceptions for 25 Nov 2026." (`apps/api/src/owner-report/owner-report.test.ts`)
- Report copy contains no alarm words ("fraud", "suspicious", "theft", "caught") (`apps/api/src/owner-report/words.test.ts`).
- Owner sees all four properties; Tunde sees only Kora Victoria Island; a front desk member gets "no access" on the report URL and on the leakage API (`apps/api/src/owner-report/owner-report.test.ts`, `apps/web/e2e/leakage.spec.ts`).
- A stay out within the group's hours (3 h 59 min and 4 h 00 min yes, 4 h 01 min no; a reversed and redone check-out once) and a vacant room re-made with no check-out are quick turns, in facts, listed for information with the summary line; the dust and maintenance re-cleans aren't (`apps/api/src/exceptions/quick-turns.test.ts`, `packages/shared/src/exceptions.test.ts`); the seed's Room 304 is one (`apps/api/src/seed/demo.test.ts`), and its line opens the reservation (`apps/web/e2e/quick-turns.spec.ts`).
- Asking Tunde records `exception.note_added` and the exception shows "Asked Tunde · …", then "Reviewed by Adaeze · …"; the front desk and other hotels are refused ; Tunde gets exactly one bell alert, the staff named on the exception and everyone else none, and it opens the panel (`apps/api/src/exceptions/quick-turns.test.ts`, `apps/web/e2e/quick-turns.spec.ts`).
- POS void exception shows actor, approver, reason and the linked re-rung bill (Stage 3).
- Acme ageing puts the 12 Oct opening balance invoice in 31–60 and the 25 Nov invoice in 0–30; totals equal the balance (`apps/api/src/city-ledger/invoices.test.ts`, `apps/api/src/seed/demo.test.ts`, `apps/web/e2e/city-ledger.spec.ts`).
- Analytics: the owner reads All hotels, switches to Year to date against last year and taps a hotel row; a GM sees one hotel and no Hotels; a new group gets **Open night audit** (`apps/web/e2e/analytics.spec.ts`); figures are summed then divided once and equal the Manager's flash, All hotels adds up its hotels, on the books counts confirmed and in-house only, members keep to their hotels (`apps/api/src/analytics/analytics.test.ts`).
- Ask Vento: the owner asks from Home and opens the answer's link; a question no tool covers gets the can't-answer reply (`apps/web/e2e/ask-vento.spec.ts`); the figures are Analytics' sums, a GM limited to Victoria Island never reads Ikeja, another group finds nothing, the daily limit comes from configuration, each question is audited without its words, a refusal or the 45 seconds give the plain message; a follow-up reaches the model with the earlier words only, someone else's or another group's conversation is not found, the 11th question starts fresh, only today's conversations continue and follow-ups count toward the limit (`apps/api/src/ask-vento/ask-vento.test.ts`); the owner's follow-up "And last month?" (`apps/web/e2e/ask-vento.spec.ts`); the whole-hotel tools are closed with the module off and without the read permission, a GM limited to Victoria Island never reads Ikeja, no output holds a guest's name or a typed note, lists stop at 10 with how many more, and the scripted rooms-out-of-order and low-stock answers come from the real tools (`apps/api/src/ask-vento/tools/whole-hotel.test.ts`); "How can I fill January?" gives a stored Suggestion (`apps/api/src/ask-vento/ask-vento.test.ts`, `apps/web/e2e/ask-vento.spec.ts`).
- Mobile layout at 375px: no horizontal scroll on the report and Leakage screens (`apps/web/e2e/accessibility.spec.ts`, `apps/web/e2e/leakage.spec.ts`).

## Open questions
- **One WhatsApp message per property or one for the group?** *Decided (owner, 1 Dec 2026):* one per hotel. The ux-writing example is per property; Mrs Okafor already gets four messages, and a bigger group may want one.
- **Send time:** right after each audit (Kora Victoria Island 01:01) or batched at a fixed morning time? *Decided (owner, 1 Dec 2026):* right after each audit.
- **Self-approved voids:** Femi rang and voided the bar bill himself. The F&B manager role needs no approver for a void after send. Should a void by the same person who rang the bill need a second person?
- *Settled (brick 12):* **ageing basis:** buckets by issue date, and **Past terms** from the due date beside them: the 12 Oct opening balance is in 31–60 days and "15 days past terms".
- **Notes vs resolution:** can the owner resolve an exception, or only comment? Who closes a note thread?
- Is a **waived no-show** an exception? *Answer:* yes, "penalty waived" (Stage 1 brick 6). Is a **post-audit correction**? Neither is in DOMAIN's exception list.
- ADR here excludes the day use from room nights but its revenue is in room revenue. Confirm whether day-use revenue counts in ADR.
- Kora Abuja's GM and staff aren't named in the demo world.
- Stage 1 promises the owner's daily report, but POS voids, comps, room discrepancies, city ledger ageing and group home come in stages 2–6. What does the stage 1 report contain? *Decided (owner, 1 Dec 2026):* the figures and the exceptions built so far; the rest join with their stages.
